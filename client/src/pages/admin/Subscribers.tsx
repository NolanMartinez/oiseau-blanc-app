import { useEffect, useState } from 'react';
import { Mail, Phone, Trash2, ChevronLeft, ChevronRight, Download, Gift, Refrigerator, Pencil, X, AlertTriangle } from 'lucide-react';
import { AdminLayout } from '../../components/admin/AdminLayout';
import api from '../../services/api';

interface Subscriber {
  id: string;
  email: string | null;
  phone: string | null;
  favoriName: string | null;
  consentEmail: boolean;
  consentPush: boolean;
  loyaltyPoints: number;
  loyaltyCode: string | null;
  createdAt: string;
  _count: { reviews: number };
}

interface PageData {
  subscribers: Subscriber[];
  total: number;
  page: number;
  pages: number;
}

interface FridgeGroup {
  frigoId: string;
  frigoName: string;
  location: string | null;
  count: number;
}

interface Recap {
  total: number;
  groups: FridgeGroup[];
  withoutFavorite: number;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function Subscribers() {
  const [data, setData] = useState<PageData | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [recap, setRecap] = useState<Recap | null>(null);
  const [deletingFridge, setDeletingFridge] = useState<string | null>(null);
  // Modale de confirmation pour la suppression de tous les abonnés d'une machine.
  const [confirmFridge, setConfirmFridge] = useState<FridgeGroup | null>(null);
  // Modale d'édition d'un abonné (corriger email / téléphone).
  const [editing, setEditing] = useState<Subscriber | null>(null);
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editError, setEditError] = useState('');
  const [editSuggestion, setEditSuggestion] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  async function fetchSubscribers(p: number) {
    setLoading(true);
    try {
      const res = await api.get(`/admin/subscribers?page=${p}`);
      setData(res.data);
    } finally {
      setLoading(false);
    }
  }

  async function fetchRecap() {
    try {
      const res = await api.get('/admin/subscribers/by-fridge');
      setRecap(res.data);
    } catch {
      /* best effort */
    }
  }

  useEffect(() => { fetchSubscribers(page); }, [page]);
  useEffect(() => { fetchRecap(); }, []);

  // Confirme réellement la suppression (depuis la modale).
  async function confirmDeleteByFridge() {
    if (!confirmFridge) return;
    const g = confirmFridge;
    setDeletingFridge(g.frigoId);
    try {
      await api.delete(`/admin/subscribers/by-fridge/${g.frigoId}`);
      await Promise.all([fetchRecap(), fetchSubscribers(1)]);
      setPage(1);
      setConfirmFridge(null);
    } finally {
      setDeletingFridge(null);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Supprimer cet abonné ?')) return;
    await api.delete(`/admin/subscribers/${id}`);
    await Promise.all([fetchSubscribers(page), fetchRecap()]);
  }

  function openEdit(s: Subscriber) {
    setEditing(s);
    setEditEmail(s.email ?? '');
    setEditPhone(s.phone ?? '');
    setEditError('');
    setEditSuggestion('');
  }

  async function saveEdit() {
    if (!editing) return;
    setEditError('');
    setEditSuggestion('');
    const email = editEmail.trim();
    const phone = editPhone.trim();
    if (!email && !phone) {
      setEditError('Un email ou un téléphone est requis.');
      return;
    }
    setSavingEdit(true);
    try {
      await api.patch(`/admin/subscribers/${editing.id}`, {
        email: email || null,
        phone: phone || null,
      });
      await Promise.all([fetchSubscribers(page), fetchRecap()]);
      setEditing(null);
    } catch (err: unknown) {
      const data = (err as { response?: { data?: { error?: string; suggestion?: string } } })?.response?.data;
      if (data?.suggestion) setEditSuggestion(String(data.suggestion));
      setEditError(data?.error ?? "Échec de l'enregistrement.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleExport() {
    setExporting(true);
    try {
      const res = await api.get('/admin/subscribers/export', { responseType: 'blob' });
      downloadBlob(res.data as Blob, 'abonnes.csv');
    } finally {
      setExporting(false);
    }
  }

  return (
    <AdminLayout title="Abonnés">
      {/* Récap par machine (frigo favori) + suppression groupée par site */}
      {recap && recap.groups.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 p-4 mb-4">
          <div className="flex items-center gap-2 mb-3">
            <Refrigerator size={16} className="text-[#319966]" />
            <h2 className="text-sm font-semibold text-gray-700">Abonnés par machine</h2>
            <span className="text-xs text-gray-400">· {recap.total} au total</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {recap.groups.map((g) => (
              <div key={g.frigoId} className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-800 truncate">{g.frigoName}</p>
                  <p className="text-xs text-gray-400 truncate">
                    {g.location ? `${g.location} · ` : ''}{g.count} abonné{g.count > 1 ? 's' : ''}
                  </p>
                </div>
                <button
                  onClick={() => setConfirmFridge(g)}
                  disabled={deletingFridge === g.frigoId}
                  title="Supprimer tous les abonnés de cette machine (changement de site)"
                  className="flex items-center gap-1.5 border border-red-300 text-red-700 px-2.5 py-1.5 rounded-lg text-xs font-medium hover:bg-red-50 disabled:opacity-50 flex-shrink-0"
                >
                  <Trash2 size={13} /> Supprimer
                </button>
              </div>
            ))}
          </div>
          {recap.withoutFavorite > 0 && (
            <p className="text-xs text-gray-400 mt-3">
              {recap.withoutFavorite} abonné{recap.withoutFavorite > 1 ? 's' : ''} sans frigo favori (non rattaché{recap.withoutFavorite > 1 ? 's' : ''} à une machine).
            </p>
          )}
        </div>
      )}

      {/* Compteur + export */}
      <div className="flex items-center justify-between mb-4">
        {data ? (
          <p className="text-sm text-gray-500">
            {data.total} abonné{data.total > 1 ? 's' : ''} au total
          </p>
        ) : <span />}
        <button
          onClick={handleExport}
          disabled={exporting}
          className="flex items-center gap-2 text-sm text-gray-600 hover:text-gray-800 border border-gray-200 hover:border-gray-300 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50"
        >
          <Download size={14} />
          {exporting ? 'Export…' : 'Exporter CSV'}
        </button>
      </div>

      {/* Tableau */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-gray-400">Chargement...</div>
        ) : data?.subscribers.length === 0 ? (
          <div className="p-8 text-center text-sm text-gray-400">Aucun abonné pour l'instant.</div>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Contact</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Friggo favori</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Consentements</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Fidélité</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Avis</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Inscrit le</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data?.subscribers.map((s) => (
                <tr key={s.id} className="hover:bg-gray-50 transition-colors">
                  <td className="px-4 py-3">
                    <div className="space-y-0.5">
                      {s.email && (
                        <div className="flex items-center gap-1.5 text-gray-700">
                          <Mail size={13} className="text-gray-400" />
                          {s.email}
                        </div>
                      )}
                      {s.phone && (
                        <div className="flex items-center gap-1.5 text-gray-700">
                          <Phone size={13} className="text-gray-400" />
                          {s.phone}
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {s.favoriName ? (
                      <div className="flex items-center gap-1.5 text-gray-700">
                        <Refrigerator size={13} className="text-[#319966]" />
                        {s.favoriName}
                      </div>
                    ) : (
                      <span className="text-gray-300">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${s.consentEmail ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-400'}`}>
                        Email
                      </span>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${s.consentPush ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-400'}`}>
                        Push
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <Gift size={13} className="text-green-500" />
                      <span className="font-semibold text-gray-800">{s.loyaltyPoints}</span>
                      <span className="text-xs text-gray-400">pts</span>
                      {s.loyaltyCode && (
                        <span className="ml-1 text-xs text-gray-400 font-mono">#{s.loyaltyCode}</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-gray-600">{s._count.reviews}</td>
                  <td className="px-4 py-3 text-gray-500">
                    {new Date(s.createdAt).toLocaleDateString('fr-FR')}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-3">
                      <button
                        onClick={() => openEdit(s)}
                        title="Modifier l'email / le téléphone"
                        className="text-gray-400 hover:text-blue-500 transition-colors"
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        onClick={() => handleDelete(s.id)}
                        title="Supprimer cet abonné"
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

        {/* Pagination */}
        {data && data.pages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-200">
            <p className="text-xs text-gray-500">
              Page {data.page} sur {data.pages}
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="p-1.5 rounded hover:bg-gray-100 disabled:opacity-40 transition-colors"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                onClick={() => setPage((p) => Math.min(data.pages, p + 1))}
                disabled={page === data.pages}
                className="p-1.5 rounded hover:bg-gray-100 disabled:opacity-40 transition-colors"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Modale de confirmation — suppression de tous les abonnés d'une machine */}
      {confirmFridge && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => deletingFridge ? null : setConfirmFridge(null)}>
          <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0">
                <AlertTriangle size={20} className="text-red-600" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-gray-800">Supprimer tous les abonnés ?</h3>
                <p className="text-sm text-gray-500 mt-0.5">
                  Machine « {confirmFridge.frigoName} »{confirmFridge.location ? ` · ${confirmFridge.location}` : ''}
                </p>
              </div>
            </div>

            <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-800 mb-5">
              <p className="font-medium mb-1">
                {confirmFridge.count} abonné{confirmFridge.count > 1 ? 's' : ''} seront supprimés définitivement.
              </p>
              <p className="text-red-700">
                Cela efface leurs comptes, leurs points et historique de fidélité, leurs avis et réponses.
                À utiliser lorsque cette machine change de site (on repart de zéro). <strong>Action irréversible.</strong>
              </p>
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                onClick={() => setConfirmFridge(null)}
                disabled={deletingFridge === confirmFridge.frigoId}
                className="px-4 py-2 text-sm font-medium text-gray-600 hover:text-gray-800 disabled:opacity-50"
              >
                Annuler
              </button>
              <button
                onClick={confirmDeleteByFridge}
                disabled={deletingFridge === confirmFridge.frigoId}
                className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-50 transition-colors"
              >
                <Trash2 size={15} />
                {deletingFridge === confirmFridge.frigoId ? 'Suppression…' : 'Supprimer définitivement'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale d'édition — corriger l'email / le téléphone d'un abonné */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => savingEdit ? null : setEditing(null)}>
          <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-gray-800">Modifier l'abonné</h3>
              <button onClick={() => setEditing(null)} className="text-gray-400 hover:text-gray-600">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1.5">Email</label>
                <input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  placeholder="adresse@email.fr"
                  className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide block mb-1.5">Téléphone</label>
                <input
                  type="tel"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="06 12 34 56 78"
                  className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {editSuggestion && (
                <button
                  type="button"
                  onClick={() => { setEditEmail(editSuggestion); setEditSuggestion(''); setEditError(''); }}
                  className="w-full text-left text-sm rounded-lg px-3 py-2 bg-blue-50 text-blue-700 border border-blue-200"
                >
                  Vouliez-vous dire <strong>{editSuggestion}</strong> ? <span className="underline">Utiliser</span>
                </button>
              )}

              {editError && (
                <p className="text-sm rounded-lg px-3 py-2 bg-red-50 text-red-700 border border-red-200">{editError}</p>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 mt-5">
              <button
                onClick={() => setEditing(null)}
                disabled={savingEdit}
                className="px-4 py-2 text-sm font-medium text-gray-600 hover:text-gray-800 disabled:opacity-50"
              >
                Annuler
              </button>
              <button
                onClick={saveEdit}
                disabled={savingEdit}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50 transition-colors"
              >
                {savingEdit ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
