import { useEffect, useState } from 'react';
import { Tag, CheckCircle2, XCircle, AlertTriangle, RefreshCw, Printer } from 'lucide-react';
import { AdminLayout } from '../../components/admin/AdminLayout';
import api from '../../services/api';

// ─────────────────────────────────────────────────────────────────────────────
// Ossature « Étiquettes barquettes ». La fonctionnalité finale imprimera sur une
// TSC TX310 (thermique 300 dpi) des étiquettes avec : nom du plat, ingrédients,
// allergènes (gras), DLC, éventuellement poids/prix — alimentées par les fiches
// techniques du module Gestion de MyCawan.
//
// ⚠️ Bloqué tant que la clé API MyCawan n'est pas renseignée côté serveur
// (MYCAWAN_API_KEY). Cette page sert à : (1) vérifier l'état de la clé, (2) explorer
// le JSON brut des fiches techniques dès que la clé arrive (pour mapper les champs),
// (3) prévisualiser le gabarit d'étiquette.
// ─────────────────────────────────────────────────────────────────────────────

interface MycawanStatus {
  configured: boolean;
  baseUrl: string;
  idDomain: string;
  idSite: string | null;
  reachable?: boolean;
  authorized?: boolean;
  message: string;
}

function StatusBanner({ status }: { status: MycawanStatus }) {
  const ok = status.configured && status.authorized;
  const warn = status.configured && !status.authorized;
  const Icon = ok ? CheckCircle2 : warn ? AlertTriangle : XCircle;
  const cls = ok
    ? 'bg-green-50 text-green-800 border-green-200'
    : warn
      ? 'bg-amber-50 text-amber-800 border-amber-200'
      : 'bg-gray-50 text-gray-600 border-gray-200';
  return (
    <div className={`flex items-start gap-3 rounded-xl border p-4 ${cls}`}>
      <Icon size={20} className="mt-0.5 flex-shrink-0" />
      <div className="text-sm">
        <p className="font-semibold">{status.message}</p>
        <p className="mt-1 text-xs opacity-80">
          API {status.baseUrl} · domaine <span className="font-mono">{status.idDomain}</span>
          {status.idSite ? <> · site <span className="font-mono">{status.idSite}</span></> : null}
        </p>
      </div>
    </div>
  );
}

// Gabarit d'étiquette TSC TX310. Dimensions provisoires (60 × 40 mm) — à ajuster
// avec le format réel des rouleaux. Les champs sont des placeholders tant qu'on
// n'a pas mappé la fiche technique MyCawan.
function LabelPreview() {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
        <Printer size={14} /> Gabarit étiquette (TSC TX310 · provisoire 60×40 mm)
      </div>
      <div
        className="mx-auto border-2 border-dashed border-gray-300 bg-white p-3 text-black"
        style={{ width: 300, height: 200 }}
      >
        <p className="truncate text-base font-bold">Nom du plat</p>
        <p className="mt-1 text-[11px] leading-snug text-gray-700">
          Ingrédients : <span className="italic text-gray-400">(fiche technique MyCawan)</span>
        </p>
        <p className="mt-1 text-[11px] leading-snug">
          Allergènes : <span className="font-bold">(en gras)</span>
        </p>
        <div className="mt-2 flex items-end justify-between">
          <p className="text-[11px]">DLC : <span className="font-mono">JJ/MM/AAAA</span></p>
          <p className="text-[11px]">Poids : <span className="font-mono">— g</span></p>
        </div>
        <p className="mt-2 text-[9px] text-gray-400">L'Oiseau Blanc Traiteur</p>
      </div>
      <p className="mt-2 text-xs text-gray-400">
        Les champs seront remplis automatiquement depuis la fiche technique une fois la clé API active.
      </p>
    </div>
  );
}

export function Etiquettes() {
  const [status, setStatus] = useState<MycawanStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [sheets, setSheets] = useState<unknown>(null);
  const [sheetsError, setSheetsError] = useState('');
  const [fetching, setFetching] = useState(false);

  async function loadStatus() {
    setLoading(true);
    try {
      const res = await api.get('/admin/mycawan/status');
      setStatus(res.data);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadStatus(); }, []);

  // Charge le JSON brut des fiches techniques (exploration / mapping à venir).
  async function loadSheets() {
    setFetching(true);
    setSheetsError('');
    setSheets(null);
    try {
      const res = await api.get('/admin/mycawan/technicalsheets');
      setSheets(res.data.data);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { error?: string } } };
      setSheetsError(e.response?.data?.error ?? 'Échec de la récupération des fiches techniques.');
    } finally {
      setFetching(false);
    }
  }

  const canFetch = status?.configured && status?.authorized;

  return (
    <AdminLayout title="Étiquettes">
      <div className="mb-5 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50">
          <Tag size={20} className="text-blue-600" />
        </div>
        <div>
          <p className="font-semibold text-gray-800">Étiquettes barquettes</p>
          <p className="text-sm text-gray-500">Impression TSC TX310 depuis les fiches techniques MyCawan.</p>
        </div>
        <button
          onClick={loadStatus}
          className="ml-auto flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          <RefreshCw size={15} /> Rafraîchir
        </button>
      </div>

      {loading ? (
        <div className="py-12 text-center text-sm text-gray-400">Chargement…</div>
      ) : !status ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          Impossible de contacter le serveur Friggo.
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-5">
            <StatusBanner status={status} />

            {!status.configured && (
              <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-600">
                <p className="font-medium text-gray-800">Prochaine étape</p>
                <p className="mt-1">
                  Obtenir la clé API auprès de Netresto/MyCawan (via Frédéric), puis la renseigner dans
                  <span className="mx-1 font-mono text-xs">MYCAWAN_API_KEY</span> sur le serveur et redémarrer.
                </p>
              </div>
            )}

            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-gray-800">Fiches techniques (Gestion)</p>
                <button
                  onClick={loadSheets}
                  disabled={!canFetch || fetching}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-40"
                >
                  {fetching ? 'Chargement…' : 'Charger'}
                </button>
              </div>
              {!canFetch && (
                <p className="mt-2 text-xs text-gray-400">
                  Disponible une fois la clé API valide.
                </p>
              )}
              {sheetsError && <p className="mt-2 text-xs text-red-600">{sheetsError}</p>}
              {sheets != null && (
                <pre className="mt-3 max-h-80 overflow-auto rounded-lg bg-gray-900 p-3 text-xs text-green-200">
                  {JSON.stringify(sheets, null, 2)}
                </pre>
              )}
            </div>
          </div>

          <LabelPreview />
        </div>
      )}
    </AdminLayout>
  );
}
