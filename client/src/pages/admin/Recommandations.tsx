import { useState, useEffect } from 'react';
import {
  Lightbulb,
  TrendingUp,
  TrendingDown,
  Eye,
  Tag,
  AlertTriangle,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AdminLayout } from '../../components/admin/AdminLayout';
import { StockModal } from '../../components/admin/StockModal';
import api from '../../services/api';

// ─── Types ────────────────────────────────────────────────────────────────────

interface PromoSuggestion {
  stockId: string;
  frigoId: string;
  frigoName: string;
  dishId: string;
  dishName: string;
  quantity: number;
  expiryDate: string;
  daysLeft: number;
  expired: boolean;
  suggestedPromoPercent: number | null;
  price: number;
  promoPrice: number | null;
  urgency: 'haute' | 'moyenne';
}

interface FridgeOption {
  id: string;
  name: string;
}

interface StockAdvice {
  stockId: string;
  frigoId: string;
  frigoName: string;
  dishId: string;
  dishName: string;
  category: string;
  quantity: number;
  expiryDate: string | null;
  type: 'augmenter' | 'reduire' | 'surveiller';
  message: string;
  recommendedQuantity: number | null;
  salesCount: number;
  crossNote: string | null;
}

function expiryLabel(promo: PromoSuggestion): string {
  if (promo.daysLeft < 0) return 'Périmé';
  if (promo.daysLeft === 0) return 'Périme aujourd\'hui';
  if (promo.daysLeft === 1) return 'Périme demain';
  return `Périme dans ${promo.daysLeft} jours`;
}

// ─── Carte promo ──────────────────────────────────────────────────────────────

function PromoCard({
  promo,
  onApplied,
  onIgnored,
}: {
  promo: PromoSuggestion;
  onApplied: () => void;
  onIgnored: () => void;
}) {
  const [percent, setPercent] = useState(promo.suggestedPromoPercent ?? 30);
  const [loading, setLoading] = useState(false);

  const promoPrice = Math.round(promo.price * (1 - percent / 100) * 100) / 100;

  async function applyPromo() {
    setLoading(true);
    try {
      await api.patch(`/admin/stock/${promo.stockId}`, { promoPercent: percent });
      onApplied();
    } finally {
      setLoading(false);
    }
  }

  async function removeStock() {
    if (!confirm(`Retirer « ${promo.dishName} » du ${promo.frigoName} ?`)) return;
    setLoading(true);
    try {
      await api.delete(`/admin/stock/${promo.stockId}`);
      onApplied();
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className={`rounded-xl border p-4 ${promo.expired ? 'border-red-200 bg-red-50' : 'border-gray-200 bg-white'}`}
    >
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="min-w-0">
          <p className="font-semibold text-gray-800 truncate">{promo.dishName}</p>
          <p className="text-xs text-gray-400 mt-0.5">{promo.frigoName}</p>
        </div>
        <span
          className={`text-xs font-medium px-2 py-0.5 rounded-full flex-shrink-0 ${
            promo.expired || promo.daysLeft <= 2
              ? 'text-red-600 bg-red-100'
              : 'text-orange-600 bg-orange-100'
          }`}
        >
          {expiryLabel(promo)}
        </span>
      </div>

      <p className="text-xs text-gray-500 mb-3">
        {promo.quantity} en stock · DLC {new Date(promo.expiryDate).toLocaleDateString('fr-FR')}
      </p>

      {promo.expired ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-red-600 flex items-center gap-1.5">
            <AlertTriangle size={14} />
            Plat périmé — à retirer du frigo.
          </p>
          <button
            onClick={removeStock}
            disabled={loading}
            className="px-3 py-1.5 text-sm bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-medium rounded-lg transition-colors flex-shrink-0"
          >
            Retirer
          </button>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 mb-3">
            <span className="text-gray-400 line-through text-sm">{promo.price.toFixed(2)} €</span>
            <span className="text-green-700 font-bold">{promoPrice.toFixed(2)} €</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 border border-gray-300 rounded-lg px-2 py-1.5">
              <input
                type="number"
                min="1"
                max="95"
                value={percent}
                onChange={(e) => setPercent(Math.min(95, Math.max(1, Number(e.target.value) || 0)))}
                className="w-12 text-sm text-center focus:outline-none"
              />
              <span className="text-sm text-gray-400">%</span>
            </div>
            <button
              onClick={applyPromo}
              disabled={loading}
              className="flex-1 px-3 py-2 text-sm bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium rounded-lg transition-colors"
            >
              {loading ? 'Application…' : 'Appliquer la promo'}
            </button>
            <button
              onClick={onIgnored}
              disabled={loading}
              className="px-3 py-2 text-sm text-gray-500 hover:text-gray-700 transition-colors"
            >
              Ignorer
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Carte conseil de stock ───────────────────────────────────────────────────

const ADVICE_STYLE: Record<
  StockAdvice['type'],
  { label: string; icon: typeof TrendingUp; cls: string }
> = {
  augmenter: { label: 'Augmenter le stock', icon: TrendingUp, cls: 'text-green-700 bg-green-50' },
  reduire: { label: 'Réduire le stock', icon: TrendingDown, cls: 'text-orange-700 bg-orange-50' },
  surveiller: { label: 'À surveiller', icon: Eye, cls: 'text-gray-600 bg-gray-100' },
};

function AdviceCard({ advice, onAdjust }: { advice: StockAdvice; onAdjust: (a: StockAdvice) => void }) {
  const style = ADVICE_STYLE[advice.type];
  const Icon = style.icon;
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="min-w-0">
          <p className="font-semibold text-gray-800 truncate">{advice.dishName}</p>
          <p className="text-xs text-gray-400 mt-0.5">{advice.frigoName}</p>
        </div>
        <span className={`flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full flex-shrink-0 ${style.cls}`}>
          <Icon size={12} />
          {style.label}
        </span>
      </div>
      <p className="text-sm text-gray-600">{advice.message}</p>
      {advice.crossNote && (
        <p className="text-xs text-blue-600 mt-1.5 flex items-center gap-1.5">
          <TrendingUp size={12} />
          {advice.crossNote}
        </p>
      )}
      <div className="flex items-center justify-between gap-3 mt-3">
        <p className="text-xs text-gray-400">
          Stock actuel : {advice.quantity}
          {advice.recommendedQuantity !== null && ` · suggéré : ${advice.recommendedQuantity}`}
        </p>
        <button
          onClick={() => onAdjust(advice)}
          className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium rounded-lg transition-colors flex-shrink-0"
        >
          <Sliders size={14} />
          Ajuster
        </button>
      </div>
    </div>
  );
}

// ─── Analyse IA (Claude) ────────────────────────────────────────────────────────

interface AiPromo {
  stockId: string;
  frigoId: string;
  frigoName: string;
  dishId: string;
  dishName: string;
  price: number;
  quantity: number;
  expiryDate: string | null;
  daysLeft: number | null;
  currentPromoPercent: number | null;
  suggestedPercent: number;
  promoPrice: number;
  reason: string;
}

interface AiStocking {
  stockId: string;
  frigoId: string;
  frigoName: string;
  dishId: string;
  dishName: string;
  quantity: number;
  expiryDate: string | null;
  salesPerWeek: number;
  action: 'augmenter' | 'reduire' | 'retirer' | 'surveiller';
  recommendedQuantity: number | null;
  reason: string;
}

interface AiResult {
  available: boolean;
  error?: string;
  model?: string;
  generatedAt?: string;
  summary?: string;
  promos?: AiPromo[];
  stocking?: AiStocking[];
}

const AI_ACTION_STYLE: Record<
  AiStocking['action'],
  { label: string; icon: typeof TrendingUp; cls: string }
> = {
  augmenter: { label: 'Augmenter', icon: TrendingUp, cls: 'text-green-700 bg-green-50' },
  reduire: { label: 'Réduire', icon: TrendingDown, cls: 'text-orange-700 bg-orange-50' },
  retirer: { label: 'Retirer', icon: Trash2, cls: 'text-red-700 bg-red-50' },
  surveiller: { label: 'À surveiller', icon: Eye, cls: 'text-gray-600 bg-gray-100' },
};

// ─── Page principale ──────────────────────────────────────────────────────────

interface AdjustModalState {
  frigoId: string;
  frigoName: string;
  fixedDish: { id: string; name: string };
  initialQuantity: number;
  initialExpiryDate: string | null;
}

export function Recommandations() {
  const [promos, setPromos] = useState<PromoSuggestion[]>([]);
  const [advice, setAdvice] = useState<StockAdvice[]>([]);
  const [loading, setLoading] = useState(true);
  const [ignored, setIgnored] = useState<Set<string>>(new Set());
  const [adjust, setAdjust] = useState<AdjustModalState | null>(null);
  const [fridges, setFridges] = useState<FridgeOption[]>([]);
  const [frigoId, setFrigoId] = useState('');
  const [ai, setAi] = useState<AiResult | null>(null);
  const [aiBusy, setAiBusy] = useState<string | null>(null);
  const [aiHour, setAiHour] = useState(5);
  const [savingHour, setSavingHour] = useState(false);
  const [hourSaved, setHourSaved] = useState(false);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiInstructions, setAiInstructions] = useState('');
  const [savingInstr, setSavingInstr] = useState(false);
  const [instrSaved, setInstrSaved] = useState(false);

  async function fetchRecommendations() {
    setLoading(true);
    try {
      const res = await api.get('/admin/recommendations');
      setPromos(res.data.promoSuggestions);
      setAdvice(res.data.stockAdvice);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { fetchRecommendations(); }, []);

  // Liste des machines (frigos) pour le filtre par site.
  useEffect(() => {
    api.get('/admin/frigos').then((res) => setFridges(res.data.fridges ?? [])).catch(() => {});
  }, []);

  // Charge l'analyse IA en cache (celle du matin) — gratuit, aucun appel IA.
  useEffect(() => {
    api.get('/admin/recommendations/ai/last')
      .then((res) => { if (res.data?.available) setAi(res.data); })
      .catch(() => {});
  }, []);

  // Charge l'heure configurée de l'analyse automatique.
  useEffect(() => {
    api.get('/admin/recommendations/ai/config')
      .then((res) => {
        if (typeof res.data?.hour === 'number') setAiHour(res.data.hour);
        if (typeof res.data?.instructions === 'string') setAiInstructions(res.data.instructions);
      })
      .catch(() => {});
  }, []);

  async function saveInstructions() {
    setSavingInstr(true);
    setInstrSaved(false);
    try {
      await api.put('/admin/recommendations/ai/config', { instructions: aiInstructions });
      setInstrSaved(true);
      setTimeout(() => setInstrSaved(false), 2500);
    } finally {
      setSavingInstr(false);
    }
  }

  // Lance une analyse IA à la demande (POST = appel payant). Sert à tester la clé.
  async function testAi() {
    setAiTesting(true);
    try {
      const res = await api.post('/admin/recommendations/ai');
      setAi(res.data);
    } catch {
      setAi({ available: false, error: "Échec du test (serveur injoignable)." });
    } finally {
      setAiTesting(false);
    }
  }

  async function saveAiHour(hour: number) {
    setAiHour(hour);
    setSavingHour(true);
    setHourSaved(false);
    try {
      await api.put('/admin/recommendations/ai/config', { hour });
      setHourSaved(true);
      setTimeout(() => setHourSaved(false), 2500);
    } finally {
      setSavingHour(false);
    }
  }

  function handleIgnore(stockId: string) {
    setIgnored((prev) => new Set(prev).add(stockId));
  }

  function handleAdjust(a: StockAdvice) {
    setAdjust({
      frigoId: a.frigoId,
      frigoName: a.frigoName,
      fixedDish: { id: a.dishId, name: a.dishName },
      initialQuantity: a.recommendedQuantity ?? a.quantity,
      initialExpiryDate: a.expiryDate,
    });
  }

  // ─── Analyse IA : l'IA PROPOSE, l'admin applique manuellement ───────────────
  // L'analyse tourne automatiquement chaque matin à 05:00 (email + cache affiché ici).

  // Applique une promo PROPOSÉE par l'IA (action explicite de l'admin).
  async function applyAiPromo(p: AiPromo) {
    setAiBusy(p.stockId);
    try {
      await api.patch(`/admin/stock/${p.stockId}`, { promoPercent: p.suggestedPercent });
      await fetchRecommendations();
      setAi((prev) => (prev ? { ...prev, promos: prev.promos?.filter((x) => x.stockId !== p.stockId) } : prev));
    } finally {
      setAiBusy(null);
    }
  }

  function adjustAiStock(s: AiStocking) {
    setAdjust({
      frigoId: s.frigoId,
      frigoName: s.frigoName,
      fixedDish: { id: s.dishId, name: s.dishName },
      initialQuantity: s.recommendedQuantity ?? s.quantity,
      initialExpiryDate: s.expiryDate,
    });
  }

  async function removeAiStock(s: AiStocking) {
    if (!confirm(`Retirer « ${s.dishName} » du ${s.frigoName} ?`)) return;
    setAiBusy(s.stockId);
    try {
      await api.delete(`/admin/stock/${s.stockId}`);
      await fetchRecommendations();
      setAi((prev) => (prev ? { ...prev, stocking: prev.stocking?.filter((x) => x.stockId !== s.stockId) } : prev));
    } finally {
      setAiBusy(null);
    }
  }

  const visiblePromos = promos.filter(
    (p) => !ignored.has(p.stockId) && (!frigoId || p.frigoId === frigoId),
  );
  const visibleAdvice = advice.filter((a) => !frigoId || a.frigoId === frigoId);

  return (
    <AdminLayout title="Recommandations">
      {/* ─── Analyse IA : l'IA propose, l'admin applique ─────────────────── */}
      <section className="mb-8">
        <div className="flex items-center flex-wrap gap-x-3 gap-y-2 mb-3">
          <div className="flex items-center gap-2">
            <Sparkles size={16} className="text-purple-600" />
            <h3 className="text-sm font-semibold text-gray-700">Analyse IA</h3>
          </div>
          <button
            onClick={testAi}
            disabled={aiTesting}
            className="flex items-center gap-1.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white text-xs font-medium px-3 py-1.5 rounded-lg transition-colors"
          >
            <Sparkles size={13} />
            {aiTesting ? 'Analyse en cours…' : 'Tester maintenant'}
          </button>
          {ai?.generatedAt && (
            <span className="text-xs text-gray-400">
              · analyse du {new Date(ai.generatedAt).toLocaleString('fr-FR')}
            </span>
          )}
          <div className="flex items-center gap-2 ml-auto">
            <span className="text-xs text-gray-500">Analyse automatique chaque jour à</span>
            <select
              value={aiHour}
              onChange={(e) => saveAiHour(Number(e.target.value))}
              disabled={savingHour}
              className="border border-gray-300 rounded-lg px-2 py-1 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-purple-500 disabled:opacity-50"
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>{String(h).padStart(2, '0')}h00</option>
              ))}
            </select>
            {hourSaved && <span className="text-xs text-green-600">✓ enregistré</span>}
          </div>
        </div>

        {/* Consigne libre : injectée dans la requête IA à chaque analyse. */}
        <div className="bg-white border border-gray-200 rounded-xl p-4 mb-4">
          <label className="block text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1.5">
            Consigne pour l'IA (optionnel)
          </label>
          <p className="text-xs text-gray-400 mb-2">
            Une demande précise prise en compte à chaque analyse. Ex. « privilégie les promos sur les desserts »,
            « ne descends jamais sous -20% », « on a beaucoup de monde le vendredi, anticipe les stocks ».
          </p>
          <textarea
            value={aiInstructions}
            onChange={(e) => setAiInstructions(e.target.value)}
            rows={3}
            maxLength={2000}
            placeholder="Laisse vide pour une analyse standard."
            className="w-full px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:border-purple-400 resize-none"
          />
          <div className="flex items-center gap-3 mt-2">
            <button
              onClick={saveInstructions}
              disabled={savingInstr}
              className="bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white text-sm font-medium px-4 py-1.5 rounded-lg transition-colors"
            >
              {savingInstr ? 'Enregistrement…' : 'Enregistrer la consigne'}
            </button>
            {instrSaved && <span className="text-xs text-green-600">✓ enregistré</span>}
            <span className="text-xs text-gray-300 ml-auto">{aiInstructions.length}/2000</span>
          </div>
        </div>

        {aiTesting && (
          <p className="text-sm text-gray-400 bg-white border border-gray-200 rounded-xl p-6 text-center">
            L'IA analyse les ventes (borne + app), les stocks et les DLC… (quelques secondes)
          </p>
        )}

        {!aiTesting && ai && !ai.available && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800">
            {ai.error ?? 'Analyse indisponible.'}
          </div>
        )}

        {!aiTesting && !ai && (
          <p className="text-sm text-gray-400 bg-white border border-gray-200 rounded-xl p-6 text-center">
            L'analyse automatique s'exécute chaque jour à {String(aiHour).padStart(2, '0')}h : les propositions de
            promotions et d'ajustements de stock s'affichent ici et sont envoyées par email aux administrateurs.
          </p>
        )}

        {!aiTesting && ai && ai.available && (
          <div className="space-y-4">
            {ai.summary && (
              <div className="bg-purple-50 border border-purple-200 rounded-xl p-4">
                <p className="text-sm text-gray-700 whitespace-pre-line">{ai.summary}</p>
                <p className="text-[11px] text-gray-400 mt-2">
                  Propositions de l'IA — rien n'est appliqué automatiquement.
                  {ai.generatedAt && ` · ${new Date(ai.generatedAt).toLocaleString('fr-FR')}`}
                </p>
              </div>
            )}

            {ai.promos && ai.promos.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
                  Promotions proposées
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {ai.promos.map((p) => (
                    <div key={p.stockId} className="rounded-xl border border-gray-200 bg-white p-4">
                      <div className="flex items-start justify-between gap-2 mb-1">
                        <div className="min-w-0">
                          <p className="font-semibold text-gray-800 truncate">{p.dishName}</p>
                          <p className="text-xs text-gray-400">{p.frigoName}</p>
                        </div>
                        <span className="text-xs font-bold text-white bg-purple-600 px-2 py-0.5 rounded-full flex-shrink-0">
                          -{p.suggestedPercent}%
                        </span>
                      </div>
                      <p className="text-xs text-gray-600 mb-2">{p.reason}</p>
                      <div className="flex items-center gap-2 mb-3 flex-wrap">
                        <span className="text-gray-400 line-through text-sm">{p.price.toFixed(2)} €</span>
                        <span className="text-green-700 font-bold">{p.promoPrice.toFixed(2)} €</span>
                        <span className="text-xs text-gray-400">
                          · {p.quantity} en stock
                          {p.daysLeft != null && ` · DLC ${p.daysLeft < 0 ? 'dépassée' : `J-${p.daysLeft}`}`}
                        </span>
                      </div>
                      <button
                        onClick={() => applyAiPromo(p)}
                        disabled={aiBusy === p.stockId}
                        className="w-full px-3 py-2 text-sm bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium rounded-lg transition-colors"
                      >
                        {aiBusy === p.stockId ? 'Application…' : `Appliquer -${p.suggestedPercent}%`}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {ai.stocking && ai.stocking.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
                  Ajustements de stock proposés
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {ai.stocking.map((s) => {
                    const style = AI_ACTION_STYLE[s.action];
                    const Icon = style.icon;
                    return (
                      <div key={s.stockId} className="rounded-xl border border-gray-200 bg-white p-4">
                        <div className="flex items-start justify-between gap-2 mb-1">
                          <div className="min-w-0">
                            <p className="font-semibold text-gray-800 truncate">{s.dishName}</p>
                            <p className="text-xs text-gray-400">{s.frigoName}</p>
                          </div>
                          <span className={`flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full flex-shrink-0 ${style.cls}`}>
                            <Icon size={12} />
                            {style.label}
                          </span>
                        </div>
                        <p className="text-xs text-gray-600 mb-2">{s.reason}</p>
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs text-gray-400">
                            Stock : {s.quantity}
                            {s.recommendedQuantity != null && ` · conseillé : ${s.recommendedQuantity}`}
                            {` · ~${s.salesPerWeek}/sem`}
                          </p>
                          {s.action === 'retirer' ? (
                            <button
                              onClick={() => removeAiStock(s)}
                              disabled={aiBusy === s.stockId}
                              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-medium rounded-lg transition-colors flex-shrink-0"
                            >
                              Retirer
                            </button>
                          ) : (
                            <button
                              onClick={() => adjustAiStock(s)}
                              className="flex items-center gap-1.5 px-3 py-1.5 text-sm bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium rounded-lg transition-colors flex-shrink-0"
                            >
                              <Sliders size={14} />
                              Ajuster
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {(!ai.promos || ai.promos.length === 0) && (!ai.stocking || ai.stocking.length === 0) && (
              <p className="text-sm text-gray-400 bg-white border border-gray-200 rounded-xl p-6 text-center">
                L'IA ne propose aucune action pour le moment.
              </p>
            )}
          </div>
        )}
      </section>

      {/* Filtre par site (machine) — même logique que la page Comptabilité. */}
      <div className="bg-white rounded-xl border border-gray-200 p-5 mb-6 max-w-3xl">
        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Machine</p>
        <select
          value={frigoId}
          onChange={(e) => setFrigoId(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <option value="">Toutes les machines</option>
          {fridges.map((f) => (
            <option key={f.id} value={f.id}>{f.name}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="text-sm text-gray-400 text-center py-12">Chargement…</div>
      ) : (
        <div className="space-y-8">
          {/* Promos suggérées */}
          <section>
            <div className="flex items-center gap-2 mb-3">
              <Tag size={16} className="text-gray-500" />
              <h3 className="text-sm font-semibold text-gray-700">
                Promotions suggérées
                {visiblePromos.length > 0 && (
                  <span className="ml-2 text-xs font-medium text-white bg-red-500 px-1.5 py-0.5 rounded-full">
                    {visiblePromos.length}
                  </span>
                )}
              </h3>
            </div>
            {visiblePromos.length === 0 ? (
              <p className="text-sm text-gray-400 bg-white border border-gray-200 rounded-xl p-6 text-center">
                Aucun plat proche de la péremption. Tout est sous contrôle.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {visiblePromos.map((promo) => (
                  <PromoCard
                    key={promo.stockId}
                    promo={promo}
                    onApplied={fetchRecommendations}
                    onIgnored={() => handleIgnore(promo.stockId)}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Conseils de stock */}
          <section>
            <div className="flex items-center gap-2 mb-3">
              <Lightbulb size={16} className="text-gray-500" />
              <h3 className="text-sm font-semibold text-gray-700">Conseils de stock</h3>
            </div>
            {visibleAdvice.length === 0 ? (
              <p className="text-sm text-gray-400 bg-white border border-gray-200 rounded-xl p-6 text-center">
                Aucun ajustement de stock conseillé pour le moment.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {visibleAdvice.map((a) => (
                  <AdviceCard key={a.stockId} advice={a} onAdjust={handleAdjust} />
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {adjust && (
        <StockModal
          frigoId={adjust.frigoId}
          frigoName={adjust.frigoName}
          fixedDish={adjust.fixedDish}
          availableDishes={[]}
          initialQuantity={adjust.initialQuantity}
          initialExpiryDate={adjust.initialExpiryDate}
          onClose={() => setAdjust(null)}
          onSaved={() => {
            setAdjust(null);
            fetchRecommendations();
          }}
        />
      )}
    </AdminLayout>
  );
}
