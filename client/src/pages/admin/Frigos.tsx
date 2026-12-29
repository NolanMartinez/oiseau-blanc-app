import { useState, useEffect } from 'react';
import { Refrigerator, Wifi, WifiOff, ChevronDown, ChevronUp, Plus, Pencil, Trash2, DoorOpen, Lock, CreditCard, Eye, EyeOff, Thermometer, Download } from 'lucide-react';
import { AdminLayout } from '../../components/admin/AdminLayout';
import { StockModal } from '../../components/admin/StockModal';
import api from '../../services/api';
import type { Fridge, FridgeDish, FridgeLocker } from '../../types/dish';

function formatSync(iso: string) {
  const diff = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (diff < 1) return 'À l\'instant';
  if (diff < 60) return `Il y a ${diff} min`;
  return `Il y a ${Math.round(diff / 60)} h`;
}

function StockBadge({ stock }: { stock: number }) {
  if (stock === 0) return (
    <span className="text-xs font-medium text-red-600 bg-red-50 px-2 py-0.5 rounded-full">Rupture</span>
  );
  if (stock <= 2) return (
    <span className="text-xs font-medium text-orange-600 bg-orange-50 px-2 py-0.5 rounded-full">{stock} restant{stock > 1 ? 's' : ''}</span>
  );
  return (
    <span className="text-xs font-medium text-green-700 bg-green-50 px-2 py-0.5 rounded-full">{stock} en stock</span>
  );
}

// Pastille date limite de consommation : rouge ≤3j, orange ≤7j, neutre au-delà
function DlcBadge({ expiryDate }: { expiryDate: string | null }) {
  if (!expiryDate) return <span className="text-xs text-gray-300">—</span>;
  const days = Math.ceil((new Date(expiryDate).getTime() - Date.now()) / 86400000);
  const dateStr = new Date(expiryDate).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });

  let label: string;
  let cls: string;
  if (days < 0) {
    label = `${dateStr} · périmé`;
    cls = 'text-red-600 bg-red-50';
  } else if (days === 0) {
    label = `${dateStr} · aujourd'hui`;
    cls = 'text-red-600 bg-red-50';
  } else if (days <= 3) {
    label = `${dateStr} · J-${days}`;
    cls = 'text-red-600 bg-red-50';
  } else if (days <= 7) {
    label = `${dateStr} · J-${days}`;
    cls = 'text-orange-600 bg-orange-50';
  } else {
    label = dateStr;
    cls = 'text-gray-500 bg-gray-100';
  }
  return <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${cls}`}>{label}</span>;
}

function PriceCell({ dish }: { dish: FridgeDish }) {
  if (dish.promoPercent && dish.promoPercent > 0) {
    return (
      <div className="flex items-center gap-1.5">
        <span className="text-gray-400 line-through">{dish.price.toFixed(2)} €</span>
        <span className="text-green-700 font-semibold">{dish.finalPrice.toFixed(2)} €</span>
        <span className="text-[10px] font-bold text-white bg-red-500 px-1.5 py-0.5 rounded">
          -{dish.promoPercent}%
        </span>
      </div>
    );
  }
  return <span className="text-gray-700 font-medium">{dish.price.toFixed(2)} €</span>;
}

// Ouverture/fermeture à distance d'un casier : empile une commande que la borne
// récupère et exécute en local (quelques secondes si elle est en ligne).
function RemoteLockerControl({ fridgeId, onChanged }: { fridgeId: string; onChanged?: () => void }) {
  const [box, setBox] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // « Vider » : remet tout le stock de la machine à 0 (ne touche pas aux portes).
  async function empty() {
    if (!confirm('Vider cette machine ? Tout le stock enregistré repasse à 0 et les promos sont retirées. À utiliser quand on retire physiquement les plats.')) return;
    setBusy(true);
    setMsg('');
    try {
      const res = await api.post(`/admin/frigos/${fridgeId}/empty`);
      setMsg(`Machine vidée (${res.data.emptied ?? 0} plat(s) remis à 0).`);
      onChanged?.();
    } catch {
      setMsg('Échec du vidage.');
    } finally {
      setBusy(false);
    }
  }

  async function send(action: 'open' | 'close_all') {
    setBusy(true);
    setMsg('');
    try {
      const boxNumber = action === 'open' ? parseInt(box, 10) : 0;
      if (action === 'open' && (!Number.isFinite(boxNumber) || boxNumber < 1 || boxNumber > 32)) {
        setMsg('Numéro de casier invalide (1–32).');
        return;
      }
      await api.post(`/admin/frigos/${fridgeId}/commands`, { board: 'A', boxNumber, action });
      setMsg(action === 'open' ? `Ouverture du casier ${boxNumber} envoyée.` : 'Fermeture envoyée.');
      if (action === 'open') setBox('');
    } catch {
      setMsg("Échec de l'envoi de la commande.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="p-4 border-t border-gray-100 bg-gray-50/50">
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Ouverture à distance</p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="number"
          min={1}
          max={32}
          value={box}
          onChange={(e) => setBox(e.target.value)}
          placeholder="N° casier"
          className="w-28 border border-gray-300 rounded-lg px-3 py-2 text-sm"
        />
        <button
          onClick={() => send('open')}
          disabled={busy || !box}
          className="flex items-center gap-1.5 bg-blue-600 text-white px-3 py-2 rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
        >
          <DoorOpen size={15} /> Ouvrir
        </button>
        <button
          onClick={() => send('close_all')}
          disabled={busy}
          className="flex items-center gap-1.5 border border-gray-300 text-gray-700 px-3 py-2 rounded-lg text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
        >
          <Lock size={15} /> Tout fermer
        </button>
        <button
          onClick={empty}
          disabled={busy}
          className="flex items-center gap-1.5 border border-red-300 text-red-700 px-3 py-2 rounded-lg text-sm font-medium hover:bg-red-50 disabled:opacity-50"
        >
          <Trash2 size={15} /> Vider
        </button>
        {msg && <span className="text-xs text-gray-500">{msg}</span>}
      </div>
      <p className="text-[11px] text-gray-400 mt-1">La borne exécute la commande sous quelques secondes (si en ligne).</p>
    </div>
  );
}

// Liste des casiers REMPLIS (remontés par la borne), chacun ouvrable à distance.
// Plus pratique en dépannage : on voit le plat et on ouvre d'un clic, sans saisir
// de numéro. Masquée si la borne n'a encore rien remonté (hors ligne / ancienne version).
function LockerList({ fridge, onChanged }: { fridge: Fridge; onChanged?: () => void }) {
  const lockers = fridge.lockers ?? [];
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [msg, setMsg] = useState('');

  async function open(l: FridgeLocker) {
    const key = `${l.board}-${l.boxNumber}`;
    setBusyKey(key);
    setMsg('');
    try {
      await api.post(`/admin/frigos/${fridge.id}/commands`, {
        board: l.board,
        boxNumber: l.boxNumber,
        action: 'open',
      });
      setMsg(`Ouverture du casier ${l.boxNumber} envoyée.`);
    } catch {
      setMsg("Échec de l'envoi de la commande.");
    } finally {
      setBusyKey(null);
    }
  }

  // « Vider » : retire le CONTENU du casier (−1 au stock du plat). Le casier
  // physique reste ; il disparaît juste de la liste des casiers remplis.
  async function empty(l: FridgeLocker) {
    if (!confirm(`Vider le contenu du casier ${l.boxNumber} (${l.dishName}) ? Le plat repasse à −1 en stock.`)) return;
    const key = `${l.board}-${l.boxNumber}`;
    setBusyKey(key);
    setMsg('');
    try {
      await api.post(`/admin/frigos/${fridge.id}/lockers/empty`, {
        board: l.board,
        boxNumber: l.boxNumber,
        dishId: l.dishId,
      });
      setMsg(`Casier ${l.boxNumber} vidé.`);
      onChanged?.();
    } catch {
      setMsg('Échec du vidage du casier.');
    } finally {
      setBusyKey(null);
    }
  }

  if (lockers.length === 0) return null;

  return (
    <div className="p-4 border-t border-gray-100">
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
        Casiers remplis ({lockers.length})
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {lockers.map((l) => {
          const key = `${l.board}-${l.boxNumber}`;
          return (
            <div
              key={key}
              className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-3 py-2"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-700">
                  Casier {l.boxNumber}
                  <span className="ml-1 text-xs font-normal text-gray-400">({l.board})</span>
                </p>
                <p className="text-xs text-gray-500 truncate">{l.dishName}</p>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  onClick={() => open(l)}
                  disabled={busyKey === key}
                  className="flex items-center gap-1.5 bg-blue-600 text-white px-3 py-1.5 rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
                >
                  <DoorOpen size={14} /> Ouvrir
                </button>
                <button
                  onClick={() => empty(l)}
                  disabled={busyKey === key}
                  title="Vider le contenu de ce casier"
                  className="flex items-center gap-1.5 border border-red-300 text-red-700 px-3 py-1.5 rounded-lg text-sm font-medium hover:bg-red-50 disabled:opacity-50"
                >
                  <Trash2 size={14} /> Vider
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {msg && <p className="text-xs text-gray-500 mt-2">{msg}</p>}
    </div>
  );
}

// Traçabilité température (HACCP) : stats récentes + export CSV par frigo.
// Les relevés n'arrivent que si la borne est en mode matériel « Réel » (jamais
// de valeur simulée historisée).
interface TempStats {
  count: number;
  min: number | null;
  max: number | null;
  avg: number | null;
  last: { temperature: number; recordedAt: string } | null;
}

function TemperatureSection({ fridge }: { fridge: Fridge }) {
  const [stats, setStats] = useState<TempStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .get(`/admin/frigos/${fridge.id}/temperatures`)
      .then((r) => { if (active) setStats(r.data.stats); })
      .catch(() => { if (active) setStats(null); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [fridge.id]);

  async function exportCsv() {
    setBusy(true);
    setMsg('');
    try {
      const params = new URLSearchParams();
      if (from) params.set('from', new Date(from).toISOString());
      if (to) params.set('to', new Date(`${to}T23:59:59`).toISOString());
      const qs = params.toString() ? `?${params.toString()}` : '';
      const res = await api.get(`/admin/frigos/${fridge.id}/temperatures.csv${qs}`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `temperatures_${fridge.name.replace(/[^\w-]+/g, '_')}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setMsg("Échec de l'export.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="p-4 border-t border-gray-100 bg-gray-50/50">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500">
        <Thermometer size={13} /> Température — traçabilité (HACCP)
      </p>

      {loading ? (
        <p className="text-xs text-gray-400">Chargement…</p>
      ) : !stats || stats.count === 0 ? (
        <p className="text-xs text-gray-400">
          Aucun relevé enregistré pour l'instant. Les relevés n'apparaissent que si la borne est en
          <span className="font-medium"> mode « Réel »</span> avec la sonde branchée.
        </p>
      ) : (
        <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
          <span className="text-gray-600">{stats.count} relevé{stats.count > 1 ? 's' : ''}</span>
          {stats.last && (
            <span className="text-gray-600">
              Dernier : <span className="font-semibold text-gray-800">{stats.last.temperature.toFixed(1)} °C</span>
              <span className="ml-1 text-xs text-gray-400">
                ({new Date(stats.last.recordedAt).toLocaleString('fr-FR')})
              </span>
            </span>
          )}
          {stats.min != null && stats.max != null && (
            <span className="text-gray-500">min {stats.min.toFixed(1)} · max {stats.max.toFixed(1)} · moy {stats.avg?.toFixed(1)} °C</span>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-gray-500">
          Du
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="ml-1 rounded-lg border border-gray-300 px-2 py-1 text-sm" />
        </label>
        <label className="text-xs text-gray-500">
          Au
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="ml-1 rounded-lg border border-gray-300 px-2 py-1 text-sm" />
        </label>
        <button
          onClick={exportCsv}
          disabled={busy || (stats?.count ?? 0) === 0}
          className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-40"
        >
          <Download size={15} /> Exporter CSV
        </button>
        {msg && <span className="text-xs text-red-600">{msg}</span>}
      </div>
      <p className="mt-1 text-[11px] text-gray-400">Période vide = tout l'historique. Fichier ouvrable dans Excel (séparateur « ; »).</p>
    </div>
  );
}

// Création / modification d'un frigo (nom, n° de série, emplacement).
function FridgeFormModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: { id?: string; name: string; serialNumber: string; location: string; teamviewerId: string; teamviewerPassword: string };
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [serialNumber, setSerialNumber] = useState(initial.serialNumber);
  const [location, setLocation] = useState(initial.location);
  const [teamviewerId, setTeamviewerId] = useState(initial.teamviewerId);
  const [teamviewerPassword, setTeamviewerPassword] = useState(initial.teamviewerPassword);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    if (!name.trim()) {
      setError('Le nom est requis.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: name.trim(),
        serialNumber: serialNumber.trim() || null,
        location: location.trim() || null,
        teamviewerId: teamviewerId.trim() || null,
        teamviewerPassword: teamviewerPassword.trim() || null,
      };
      if (initial.id) await api.patch(`/admin/frigos/${initial.id}`, payload);
      else await api.post('/admin/frigos', payload);
      onSaved();
    } catch {
      setError("Erreur lors de l'enregistrement.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="mb-4 text-lg font-bold text-gray-800">
          {initial.id ? 'Modifier le frigo' : 'Ajouter un frigo'}
        </h3>
        <label className="mb-1 block text-sm font-medium text-gray-700">Nom *</label>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Frigo ..."
          className="mb-3 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        />
        <label className="mb-1 block text-sm font-medium text-gray-700">Numéro de série</label>
        <input
          value={serialNumber}
          onChange={(e) => setSerialNumber(e.target.value)}
          placeholder="SN-..."
          className="mb-3 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        />
        <label className="mb-1 block text-sm font-medium text-gray-700">Emplacement</label>
        <input
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          placeholder="Adresse / lieu"
          className="mb-4 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        />
        <div className="mb-4 grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">ID TeamViewer</label>
            <input
              value={teamviewerId}
              onChange={(e) => setTeamviewerId(e.target.value)}
              placeholder="123 456 789"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700">Mot de passe TeamViewer</label>
            <input
              value={teamviewerPassword}
              onChange={(e) => setTeamviewerPassword(e.target.value)}
              placeholder="••••••"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
        {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Annuler
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            Enregistrer
          </button>
        </div>
      </div>
    </div>
  );
}

function FridgeCard({
  fridge,
  onEditDish,
  onRemoveDish,
  onEditFridge,
  onDeleteFridge,
  onChanged,
}: {
  fridge: Fridge;
  onEditDish: (fridge: Fridge, dish: FridgeDish) => void;
  onRemoveDish: (dish: FridgeDish) => void;
  onEditFridge: (fridge: Fridge) => void;
  onDeleteFridge: (fridge: Fridge) => void;
  onChanged: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [showTvPassword, setShowTvPassword] = useState(false);

  // Jauge de remplissage : casiers remplis (remontés par la borne) sur la
  // capacité physique. Une carte Bicom = 32 casiers (matrice 4×8) ; on multiplie
  // par le nombre de cartes vues dans les casiers remplis (défaut 1).
  const lockers = fridge.lockers ?? [];
  const filledLockers = lockers.length;
  const boards = filledLockers > 0 ? new Set(lockers.map((l) => l.board)).size : 1;
  const lockerCapacity = Math.max(boards, 1) * 32;
  const fillPct = lockerCapacity > 0 ? Math.min(100, Math.round((filledLockers / lockerCapacity) * 100)) : 0;
  // On n'affiche la jauge que si la donnée est fiable : machine en ligne (elle
  // pousse sa carte, [] = vraiment vide) ou au moins un casier connu.
  const showLockers = fridge.online || filledLockers > 0;
  const gaugeColor = fillPct === 0 ? 'bg-red-400' : fillPct < 34 ? 'bg-amber-400' : 'bg-emerald-500';

  return (
    <div className={`bg-white rounded-xl border overflow-hidden transition-all ${
      fridge.online ? 'border-gray-200' : 'border-gray-200 opacity-80'
    }`}>
      <div
        className="flex items-center justify-between p-5 cursor-pointer select-none"
        onClick={() => setExpanded((v) => !v)}
      >
        <div className="flex items-center gap-4 min-w-0">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${
            fridge.online ? 'bg-blue-50' : 'bg-gray-100'
          }`}>
            <Refrigerator size={20} className={fridge.online ? 'text-blue-600' : 'text-gray-400'} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="font-semibold text-gray-800 truncate">{fridge.name}</p>
              {fridge.online ? (
                <span className="flex items-center gap-1 text-xs text-green-700 bg-green-50 px-2 py-0.5 rounded-full font-medium flex-shrink-0">
                  <Wifi size={11} />En ligne
                </span>
              ) : (
                <span className="flex items-center gap-1 text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full font-medium flex-shrink-0">
                  <WifiOff size={11} />Hors ligne
                </span>
              )}
            </div>
            <p className="text-xs text-gray-400 mt-0.5 truncate">
              {fridge.serialNumber && (
                <span className="font-mono text-gray-500">N° {fridge.serialNumber}</span>
              )}
              {fridge.serialNumber && fridge.location ? ' · ' : ''}
              {fridge.location}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 sm:gap-6 flex-shrink-0">
          {fridge.tpeOk != null && (
            <div
              title={fridge.tpeDetail ?? undefined}
              className={`hidden sm:flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                fridge.tpeOk ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-600'
              }`}
            >
              <CreditCard size={12} />
              {fridge.tpeOk ? 'TPE OK' : 'TPE KO'}
            </div>
          )}
          {fridge.online && fridge.temperature !== null && (
            <div className="text-right hidden sm:block">
              <p className="text-lg font-bold text-gray-800">{fridge.temperature}°C</p>
              <p className="text-xs text-gray-400">Température</p>
            </div>
          )}
          <div className="text-right">
            <p className="text-sm font-semibold text-gray-700">{fridge.dishes.length}</p>
            <p className="text-xs text-gray-400">Plats</p>
          </div>
          {showLockers && (
            <div className="text-right" title={`${filledLockers} casier(s) rempli(s) sur ${lockerCapacity}`}>
              <p className="text-sm font-semibold text-gray-700">
                {filledLockers}<span className="font-normal text-gray-300">/{lockerCapacity}</span>
              </p>
              <p className="text-xs text-gray-400">Casiers</p>
              <div className="mt-1 ml-auto h-1.5 w-16 overflow-hidden rounded-full bg-gray-100">
                <div
                  className={`h-full rounded-full transition-all ${gaugeColor}`}
                  style={{ width: `${fillPct}%` }}
                />
              </div>
            </div>
          )}
          <div className="text-right hidden sm:block">
            <p className="text-xs text-gray-400">{formatSync(fridge.lastSync)}</p>
            <p className="text-xs text-gray-300">Sync</p>
          </div>
          <button
            onClick={(e) => { e.stopPropagation(); onEditFridge(fridge); }}
            title="Modifier le frigo"
            className="text-gray-400 transition-colors hover:text-gray-700"
          >
            <Pencil size={15} />
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); onDeleteFridge(fridge); }}
            title="Supprimer le frigo"
            className="text-gray-400 transition-colors hover:text-red-500"
          >
            <Trash2 size={15} />
          </button>
          {expanded ? (
            <ChevronUp size={16} className="text-gray-400" />
          ) : (
            <ChevronDown size={16} className="text-gray-400" />
          )}
        </div>
      </div>

      {expanded && (
        <div className="border-t border-gray-100">
          {(fridge.teamviewerId || fridge.teamviewerPassword) && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-gray-100 bg-gray-50 px-5 py-2.5 text-sm">
              <span className="text-xs font-semibold uppercase tracking-wide text-gray-400">TeamViewer</span>
              {fridge.teamviewerId && (
                <span className="text-gray-600">ID : <span className="font-mono font-medium text-gray-800">{fridge.teamviewerId}</span></span>
              )}
              {fridge.teamviewerPassword && (
                <span className="inline-flex items-center gap-1.5 text-gray-600">
                  Mot de passe :
                  <span className="font-mono font-medium text-gray-800">
                    {showTvPassword ? fridge.teamviewerPassword : '••••••••'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowTvPassword((v) => !v)}
                    className="text-gray-400 hover:text-gray-700"
                    title={showTvPassword ? 'Masquer' : 'Afficher'}
                    aria-label={showTvPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                  >
                    {showTvPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </span>
              )}
            </div>
          )}
          {fridge.dishes.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-6">Aucun plat dans ce frigo.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="text-left px-5 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">Plat</th>
                    <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">Prix</th>
                    <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">Stock</th>
                    <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">DLC</th>
                    <th className="px-4 py-2.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {fridge.dishes.map((dish) => (
                    <tr key={dish.stockId} className="hover:bg-gray-50 transition-colors">
                      <td className="px-5 py-3">
                        <p className="font-medium text-gray-800">{dish.name}</p>
                        <p className="text-xs text-gray-400">{dish.category}</p>
                      </td>
                      <td className="px-4 py-3"><PriceCell dish={dish} /></td>
                      <td className="px-4 py-3"><StockBadge stock={dish.stock} /></td>
                      <td className="px-4 py-3"><DlcBadge expiryDate={dish.expiryDate} /></td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => onEditDish(fridge, dish)}
                            title="Modifier le stock"
                            className="text-gray-400 hover:text-gray-700 transition-colors"
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            onClick={() => onRemoveDish(dish)}
                            title="Retirer du frigo"
                            className="text-gray-400 hover:text-red-500 transition-colors"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <LockerList fridge={fridge} onChanged={onChanged} />
          <TemperatureSection fridge={fridge} />
          <RemoteLockerControl fridgeId={fridge.id} onChanged={onChanged} />
        </div>
      )}
    </div>
  );
}

interface ModalState {
  frigoId: string;
  frigoName: string;
  fixedDish: { id: string; name: string } | null;
  availableDishes: { id: string; name: string }[];
  initialQuantity?: number;
  initialExpiryDate?: string | null;
  stockId?: string | null;
  initialPromoPercent?: number | null;
}

export function Frigos() {
  const [fridges, setFridges] = useState<Fridge[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<ModalState | null>(null);
  const [fridgeForm, setFridgeForm] = useState<
    { id?: string; name: string; serialNumber: string; location: string; teamviewerId: string; teamviewerPassword: string } | null
  >(null);

  async function fetchData() {
    setLoading(true);
    try {
      const frigosRes = await api.get('/admin/frigos');
      setFridges(frigosRes.data.fridges);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { fetchData(); }, []);

  function handleEditDish(fridge: Fridge, dish: FridgeDish) {
    setModal({
      frigoId: fridge.id,
      frigoName: fridge.name,
      fixedDish: { id: dish.id, name: dish.name },
      availableDishes: [],
      initialQuantity: dish.stock,
      initialExpiryDate: dish.expiryDate,
      stockId: dish.stockId,
      initialPromoPercent: dish.promoPercent,
    });
  }

  async function handleRemoveDish(dish: FridgeDish) {
    if (!confirm(`Retirer « ${dish.name} » de ce frigo ?`)) return;
    await api.delete(`/admin/stock/${dish.stockId}`);
    fetchData();
  }

  function handleSaved() {
    setModal(null);
    fetchData();
  }

  async function handleDeleteFridge(fridge: Fridge) {
    if (!confirm(`Supprimer le frigo « ${fridge.name} » ? Son stock sera retiré.`)) return;
    await api.delete(`/admin/frigos/${fridge.id}`);
    fetchData();
  }

  function handleSavedFridge() {
    setFridgeForm(null);
    fetchData();
  }

  const online = fridges.filter((f) => f.online).length;

  return (
    <AdminLayout title="Frigos">
      {!loading && (
        <div className="flex items-center gap-6 mb-5">
          <p className="text-sm text-gray-500">{fridges.length} frigo{fridges.length !== 1 ? 's' : ''}</p>
          <span className="text-gray-200">|</span>
          <p className="text-sm text-green-600 font-medium">{online} en ligne</p>
          {fridges.length - online > 0 && (
            <>
              <span className="text-gray-200">|</span>
              <p className="text-sm text-gray-400">{fridges.length - online} hors ligne</p>
            </>
          )}
          <button
            onClick={() => setFridgeForm({ name: '', serialNumber: '', location: '', teamviewerId: '', teamviewerPassword: '' })}
            className="ml-auto flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            <Plus size={15} />
            Ajouter un frigo
          </button>
        </div>
      )}

      {loading ? (
        <div className="text-sm text-gray-400 text-center py-12">Chargement…</div>
      ) : (
        <div className="space-y-3">
          {fridges.map((fridge) => (
            <FridgeCard
              key={fridge.id}
              fridge={fridge}
              onEditDish={handleEditDish}
              onRemoveDish={handleRemoveDish}
              onEditFridge={(f) => setFridgeForm({ id: f.id, name: f.name, serialNumber: f.serialNumber ?? '', location: f.location ?? '', teamviewerId: f.teamviewerId ?? '', teamviewerPassword: f.teamviewerPassword ?? '' })}
              onDeleteFridge={handleDeleteFridge}
              onChanged={fetchData}
            />
          ))}
        </div>
      )}

      {modal && (
        <StockModal
          frigoId={modal.frigoId}
          frigoName={modal.frigoName}
          fixedDish={modal.fixedDish}
          availableDishes={modal.availableDishes}
          initialQuantity={modal.initialQuantity}
          initialExpiryDate={modal.initialExpiryDate}
          stockId={modal.stockId}
          initialPromoPercent={modal.initialPromoPercent}
          onClose={() => setModal(null)}
          onSaved={handleSaved}
        />
      )}

      {fridgeForm && (
        <FridgeFormModal
          initial={fridgeForm}
          onClose={() => setFridgeForm(null)}
          onSaved={handleSavedFridge}
        />
      )}
    </AdminLayout>
  );
}
