import { useEffect, useMemo, useState } from 'react';
import { Tag, CheckCircle2, XCircle, AlertTriangle, RefreshCw, Printer, Search } from 'lucide-react';
import { AdminLayout } from '../../components/admin/AdminLayout';
import api from '../../services/api';

// ─────────────────────────────────────────────────────────────────────────────
// Étiquettes barquettes : on choisit une fiche technique MyCawan (Gestion), on
// prévisualise l'étiquette (nom + ingrédients + allergènes en gras) et on
// l'imprime (TSC TX310, thermique). La clé API reste côté serveur.
//
// ⚠️ Format d'étiquette PROVISOIRE (60 × 40 mm) — à valider sur l'imprimante réelle.
// ─────────────────────────────────────────────────────────────────────────────

const LABEL_W_MM = 60;
const LABEL_H_MM = 40;

interface MycawanStatus {
  configured: boolean;
  baseUrl: string;
  idDomain: string;
  idSite: string | null;
  reachable?: boolean;
  authorized?: boolean;
  fichesCount?: number;
  message: string;
}
interface FicheSummary { id: number; name: string; family: string | null; allergens: string[]; }
interface FicheLabel { id: number; name: string; family: string | null; ingredients: string[]; allergens: string[]; }

function StatusBanner({ status }: { status: MycawanStatus }) {
  const ok = status.configured && status.authorized;
  const warn = status.configured && status.authorized === false;
  const Icon = ok ? CheckCircle2 : warn ? AlertTriangle : XCircle;
  const cls = ok ? 'bg-green-50 text-green-800 border-green-200'
    : warn ? 'bg-amber-50 text-amber-800 border-amber-200'
    : 'bg-gray-50 text-gray-600 border-gray-200';
  return (
    <div className={`flex items-start gap-3 rounded-xl border p-3 ${cls}`}>
      <Icon size={18} className="mt-0.5 flex-shrink-0" />
      <p className="text-sm font-medium">{status.message}</p>
    </div>
  );
}

// Étiquette telle qu'elle sera imprimée (et prévisualisée). mm → rendu réel à l'impression.
function Label({ fiche }: { fiche: FicheLabel }) {
  return (
    <div
      id="print-label"
      className="border border-gray-300 bg-white p-2 text-black"
      style={{ width: `${LABEL_W_MM}mm`, height: `${LABEL_H_MM}mm`, overflow: 'hidden' }}
    >
      <p className="font-bold leading-tight" style={{ fontSize: '11pt' }}>{fiche.name}</p>
      {fiche.ingredients.length > 0 && (
        <p className="mt-1 leading-snug" style={{ fontSize: '7pt' }}>
          <span className="font-semibold">Ingrédients : </span>
          {fiche.ingredients.join(', ')}
        </p>
      )}
      <p className="mt-1 leading-snug" style={{ fontSize: '7pt' }}>
        <span className="font-semibold">Allergènes : </span>
        {fiche.allergens.length > 0
          ? fiche.allergens.map((a, i) => (
              <span key={a}><span className="font-bold">{a}</span>{i < fiche.allergens.length - 1 ? ', ' : ''}</span>
            ))
          : <span className="italic">aucun déclaré</span>}
      </p>
      <p className="mt-1 text-gray-500" style={{ fontSize: '6pt' }}>L'Oiseau Blanc Traiteur</p>
    </div>
  );
}

export function Etiquettes() {
  const [status, setStatus] = useState<MycawanStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [list, setList] = useState<FicheSummary[]>([]);
  const [listErr, setListErr] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<FicheLabel | null>(null);
  const [loadingFiche, setLoadingFiche] = useState(false);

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

  async function loadList() {
    setListErr('');
    try {
      const res = await api.get('/admin/mycawan/fiches');
      setList(res.data.fiches);
    } catch (err: unknown) {
      const e = err as { response?: { data?: { error?: string } } };
      setListErr(e.response?.data?.error ?? 'Échec du chargement des fiches.');
    }
  }

  useEffect(() => { loadStatus(); }, []);
  useEffect(() => {
    if (status?.configured && status?.authorized) loadList();
  }, [status?.configured, status?.authorized]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return list.slice(0, 50);
    return list.filter((f) => f.name.toLowerCase().includes(q)).slice(0, 100);
  }, [list, query]);

  async function selectFiche(id: number) {
    setLoadingFiche(true);
    try {
      const res = await api.get(`/admin/mycawan/fiches/${id}`);
      setSelected(res.data.fiche);
    } catch {
      setSelected(null);
    } finally {
      setLoadingFiche(false);
    }
  }

  const canUse = status?.configured && status?.authorized;

  return (
    <AdminLayout title="Étiquettes">
      {/* Styles d'impression : on n'imprime QUE l'étiquette, à la bonne taille. */}
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          #print-label, #print-label * { visibility: visible !important; }
          #print-label { position: fixed; left: 0; top: 0; border: none !important; }
          @page { size: ${LABEL_W_MM}mm ${LABEL_H_MM}mm; margin: 0; }
        }
      `}</style>

      <div className="mb-4 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50">
          <Tag size={20} className="text-blue-600" />
        </div>
        <div>
          <p className="font-semibold text-gray-800">Étiquettes barquettes</p>
          <p className="text-sm text-gray-500">Fiches techniques MyCawan → impression TSC TX310.</p>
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
        <div className="space-y-4">
          <StatusBanner status={status} />

          {!canUse ? (
            <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-600">
              Renseigne <span className="font-mono text-xs">MYCAWAN_API_KEY</span> côté serveur, puis redémarre.
            </div>
          ) : (
            <div className="grid gap-5 lg:grid-cols-2">
              {/* Sélecteur de fiche */}
              <div className="rounded-xl border border-gray-200 bg-white p-4">
                <div className="relative mb-3">
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Rechercher une fiche technique…"
                    className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm"
                  />
                </div>
                {listErr && <p className="mb-2 text-xs text-red-600">{listErr}</p>}
                <div className="max-h-96 divide-y divide-gray-50 overflow-auto rounded-lg border border-gray-100">
                  {filtered.length === 0 ? (
                    <p className="p-3 text-xs text-gray-400">Aucune fiche.</p>
                  ) : (
                    filtered.map((f) => (
                      <button
                        key={f.id}
                        onClick={() => selectFiche(f.id)}
                        className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-blue-50 ${
                          selected?.id === f.id ? 'bg-blue-50' : ''
                        }`}
                      >
                        <span className="min-w-0 truncate text-gray-800">{f.name}</span>
                        {f.allergens.length > 0 && (
                          <span className="flex-shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700">
                            {f.allergens.length} allerg.
                          </span>
                        )}
                      </button>
                    ))
                  )}
                </div>
                <p className="mt-2 text-[11px] text-gray-400">
                  {status.fichesCount ?? list.length} fiches · affichage limité, affine la recherche.
                </p>
              </div>

              {/* Aperçu + impression */}
              <div className="rounded-xl border border-gray-200 bg-white p-4">
                <p className="mb-3 text-sm font-semibold text-gray-800">Aperçu de l'étiquette</p>
                {loadingFiche ? (
                  <p className="text-sm text-gray-400">Chargement de la fiche…</p>
                ) : selected ? (
                  <>
                    <div className="flex justify-center rounded-lg bg-gray-50 p-4">
                      <Label fiche={selected} />
                    </div>
                    <button
                      onClick={() => window.print()}
                      className="mt-4 flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
                    >
                      <Printer size={16} /> Imprimer
                    </button>
                    <p className="mt-2 text-[11px] text-gray-400">
                      Format {LABEL_W_MM}×{LABEL_H_MM} mm (provisoire). Choisis l'imprimante TSC TX310 dans la boîte d'impression.
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-gray-400">Sélectionne une fiche à gauche.</p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </AdminLayout>
  );
}
