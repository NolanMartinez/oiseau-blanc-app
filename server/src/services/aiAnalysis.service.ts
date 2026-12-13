import { prisma } from '../utils/prisma';
import { logger } from '../utils/logger';
import { sendAiAnalysisEmail } from './email.service';
import { getAiConfig } from './settings.service';

// Analyse IA des stocks : un modèle OpenAI (gpt-4o-mini par défaut) reçoit les données
// agrégées par (frigo, plat) — ventes BORNE + APP, stock, DLC, prix/marge, note — et propose :
//  • des promotions (avec % + raison) pour écouler avant péremption, en tenant
//    compte de la probabilité d'écoulement (vitesse de vente × jours restants),
//  • des ajustements de stock par frigo (augmenter / réduire), en comparant les
//    frigos entre eux.
// Les décisions viennent du modèle, mais on les RÉ-ANCRE sur les vrais stockId
// (anti-hallucination) et on enrichit avec les données réelles pour garder les
// actions « Appliquer » côté admin.

const WINDOW_DAYS = 21; // fenêtre d'analyse de la vitesse de vente
const DAY_MS = 24 * 60 * 60 * 1000;
// Modèle OpenAI (configurable via OPENAI_MODEL). gpt-4o-mini : bon rapport qualité/prix.
const MODEL = process.env['OPENAI_MODEL'] || 'gpt-4o-mini';

const round2 = (n: number) => Math.round(n * 100) / 100;

interface StockInfo {
  stockId: string;
  frigoId: string;
  frigoName: string;
  location: string | null;
  dishId: string;
  dishName: string;
  category: string;
  price: number;
  costPrice: number | null;
  quantity: number;
  currentPromoPercent: number | null;
  expiryDate: Date | null;
  daysLeft: number | null;
  salesPerWeek: number;
  salesCount: number; // sur la fenêtre
  ratingAvg: number | null;
  ratingCount: number;
}

// Agrège toutes les données utiles par (frigo, plat).
async function buildStockInfos(): Promise<StockInfo[]> {
  const now = new Date();
  const since = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);

  const [fridges, stocks, sales, purchases, ratings] = await Promise.all([
    prisma.fridge.findMany({ select: { id: true, name: true, location: true } }),
    prisma.fridgeStock.findMany({
      include: {
        dish: { select: { id: true, name: true, category: true, price: true, costPrice: true, isActive: true } },
      },
    }),
    // Ventes borne (table `ventes`) — le canal principal.
    prisma.sale.groupBy({ by: ['frigoId', 'dishId'], where: { soldAt: { gte: since } }, _count: { _all: true } }),
    // Achats via l'app (table `achats`).
    prisma.purchase.groupBy({ by: ['frigoId', 'dishId'], where: { purchasedAt: { gte: since } }, _count: { _all: true } }),
    prisma.review.groupBy({ by: ['dishId'], _avg: { rating: true }, _count: { rating: true } }),
  ]);

  const fridgeById = new Map(fridges.map((f) => [f.id, f]));
  const ratingByDish = new Map(ratings.map((r) => [r.dishId, r]));
  // Ventes = borne + app, fusionnées par (frigo, plat).
  const salesMap = new Map<string, number>();
  for (const s of sales) salesMap.set(`${s.frigoId}|${s.dishId}`, (salesMap.get(`${s.frigoId}|${s.dishId}`) ?? 0) + s._count._all);
  for (const p of purchases) salesMap.set(`${p.frigoId}|${p.dishId}`, (salesMap.get(`${p.frigoId}|${p.dishId}`) ?? 0) + p._count._all);

  const todayStr = now.toISOString().slice(0, 10);

  return stocks
    .filter((s) => s.dish.isActive)
    .map((s) => {
      const f = fridgeById.get(s.frigoId);
      const count = salesMap.get(`${s.frigoId}|${s.dish.id}`) ?? 0;
      const rating = ratingByDish.get(s.dish.id);
      let daysLeft: number | null = null;
      if (s.expiryDate) {
        const expiryStr = s.expiryDate.toISOString().slice(0, 10);
        daysLeft = Math.round((Date.parse(expiryStr) - Date.parse(todayStr)) / DAY_MS);
      }
      return {
        stockId: s.id,
        frigoId: s.frigoId,
        frigoName: f?.name ?? s.frigoId,
        location: f?.location ?? null,
        dishId: s.dish.id,
        dishName: s.dish.name,
        category: s.dish.category,
        price: s.dish.price,
        costPrice: s.dish.costPrice,
        quantity: s.quantity,
        currentPromoPercent: s.promoPercent,
        expiryDate: s.expiryDate,
        daysLeft,
        salesPerWeek: round2((count / WINDOW_DAYS) * 7),
        salesCount: count,
        ratingAvg: rating && rating._avg.rating != null ? Math.round(rating._avg.rating * 10) / 10 : null,
        ratingCount: rating?._count.rating ?? 0,
      };
    });
}

// Données compactes envoyées au modèle (clés courtes = moins de tokens).
function toModelRow(s: StockInfo) {
  return {
    id: s.stockId,
    frigo: s.frigoName,
    plat: s.dishName,
    cat: s.category,
    prix: s.price,
    cout: s.costPrice,
    stock: s.quantity,
    promo: s.currentPromoPercent,
    joursAvantDLC: s.daysLeft,
    ventesParSemaine: s.salesPerWeek,
    ventes21j: s.salesCount,
    note: s.ratingAvg,
    nbAvis: s.ratingCount,
  };
}

const SYSTEM_PROMPT = `Tu es analyste pour "Friggo", un réseau de frigos connectés d'un traiteur (plats frais à emporter). Tu reçois les données agrégées par couple (frigo, plat).

Ton rôle : proposer des décisions concrètes et chiffrées, en français, basées UNIQUEMENT sur les données fournies (n'invente aucun plat, frigo ou chiffre).

1) PROMOTIONS : repère les plats à risque d'invendu AVANT leur DLC. Raisonne sur la PROBABILITÉ D'ÉCOULEMENT = ventesParSemaine rapportée aux joursAvantDLC, comparée au stock. Si le plat va s'écouler tout seul, ne propose PAS de promo. Sinon propose un pourcentage de remise adapté (plus fort si la DLC est proche et le surplus important). Ignore les plats déjà en promo (promo non nul) sauf si clairement insuffisant. N'applique pas de promo à un plat périmé (joursAvantDLC < 0) : il faut le retirer.

2) STOCK : pour chaque frigo, conseille d'augmenter le stock des plats qui se vendent vite (ruptures probables) et de réduire ceux qui se vendent peu ou pas. Compare les frigos : si un plat cartonne dans un frigo et stagne dans un autre, dis-le. Donne une quantité conseillée réaliste.

Priorise : ne remonte que les actions utiles (pas de "tout va bien" ligne par ligne). Sois concis.

Réponds UNIQUEMENT avec un objet JSON valide (aucun texte autour, pas de bloc markdown) selon ce schéma exact :
{
  "summary": "2 à 4 phrases de synthèse de la situation et des priorités",
  "promos": [ { "id": "<id du stock>", "percent": <entier 1-80>, "reason": "<pourquoi, avec les chiffres>" } ],
  "stocking": [ { "id": "<id du stock>", "action": "augmenter"|"reduire"|"retirer"|"surveiller", "recommendedQuantity": <entier ou null>, "reason": "<pourquoi, avec les chiffres>" } ]
}`;

interface AiItem {
  id?: unknown;
  percent?: unknown;
  action?: unknown;
  recommendedQuantity?: unknown;
  reason?: unknown;
}

function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('Pas de JSON dans la réponse IA');
  return JSON.parse(trimmed.slice(start, end + 1));
}

export interface AiAnalysisResult {
  available: boolean;
  error?: string;
  model?: string;
  generatedAt?: string;
  summary?: string;
  promos?: unknown[];
  stocking?: unknown[];
}

export async function runAiAnalysis(): Promise<AiAnalysisResult> {
  const apiKey = process.env['OPENAI_API_KEY'];
  if (!apiKey) {
    return { available: false, error: 'OPENAI_API_KEY non configurée sur le serveur.' };
  }

  const infos = await buildStockInfos();
  if (infos.length === 0) {
    return { available: true, model: MODEL, generatedAt: new Date().toISOString(), summary: 'Aucun stock à analyser.', promos: [], stocking: [] };
  }
  const byId = new Map(infos.map((s) => [s.stockId, s]));

  // Consigne libre saisie par l'admin (ex. « privilégie les desserts », « pas en dessous de -20% »).
  const { instructions } = await getAiConfig();
  const adminNote = instructions.trim()
    ? `Consigne spécifique de l'administrateur (à respecter en priorité, sans jamais inventer de données) :\n${instructions.trim()}\n\n`
    : '';

  const userContent =
    `Fenêtre d'analyse des ventes : ${WINDOW_DAYS} derniers jours. Date du jour : ${new Date().toISOString().slice(0, 10)}.\n\n` +
    adminNote +
    `Données (1 ligne par couple frigo/plat) :\n` +
    JSON.stringify(infos.map(toModelRow));

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000);
  let data: { choices?: { message?: { content?: string } }[] };
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 4096,
        temperature: 0.3,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userContent },
        ],
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      logger.error({ status: res.status, body: body.slice(0, 500) }, 'Analyse IA : erreur API OpenAI');
      return { available: false, error: `Erreur API IA (${res.status}).` };
    }
    data = (await res.json()) as typeof data;
  } catch (e) {
    logger.error({ err: e instanceof Error ? e.message : e }, 'Analyse IA : appel échoué');
    return { available: false, error: "Impossible de contacter l'IA (délai dépassé ?)." };
  } finally {
    clearTimeout(timeout);
  }

  const text = data.choices?.[0]?.message?.content ?? '';
  let parsed: { summary?: unknown; promos?: unknown; stocking?: unknown };
  try {
    parsed = extractJson(text) as typeof parsed;
  } catch (e) {
    logger.error({ err: e instanceof Error ? e.message : e, text: text.slice(0, 500) }, 'Analyse IA : JSON illisible');
    return { available: false, error: "Réponse de l'IA illisible." };
  }

  // Ré-ancrage sur les vrais stocks + enrichissement (anti-hallucination).
  const promos = (Array.isArray(parsed.promos) ? parsed.promos : [])
    .map((raw) => {
      const item = raw as AiItem;
      const s = typeof item.id === 'string' ? byId.get(item.id) : undefined;
      if (!s) return null;
      const percent = Math.max(1, Math.min(80, Math.round(Number(item.percent) || 0)));
      if (!percent) return null;
      return {
        stockId: s.stockId,
        frigoId: s.frigoId,
        frigoName: s.frigoName,
        dishId: s.dishId,
        dishName: s.dishName,
        price: s.price,
        quantity: s.quantity,
        expiryDate: s.expiryDate,
        daysLeft: s.daysLeft,
        currentPromoPercent: s.currentPromoPercent,
        suggestedPercent: percent,
        promoPrice: round2(s.price * (1 - percent / 100)),
        reason: typeof item.reason === 'string' ? item.reason : '',
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const allowedActions = new Set(['augmenter', 'reduire', 'retirer', 'surveiller']);
  const stocking = (Array.isArray(parsed.stocking) ? parsed.stocking : [])
    .map((raw) => {
      const item = raw as AiItem;
      const s = typeof item.id === 'string' ? byId.get(item.id) : undefined;
      if (!s) return null;
      const action = typeof item.action === 'string' && allowedActions.has(item.action) ? item.action : 'surveiller';
      const recQ = item.recommendedQuantity == null ? null : Math.max(0, Math.round(Number(item.recommendedQuantity) || 0));
      return {
        stockId: s.stockId,
        frigoId: s.frigoId,
        frigoName: s.frigoName,
        dishId: s.dishId,
        dishName: s.dishName,
        quantity: s.quantity,
        expiryDate: s.expiryDate,
        salesPerWeek: s.salesPerWeek,
        action,
        recommendedQuantity: recQ,
        reason: typeof item.reason === 'string' ? item.reason : '',
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const result: AiAnalysisResult = {
    available: true,
    model: MODEL,
    generatedAt: new Date().toISOString(),
    summary: typeof parsed.summary === 'string' ? parsed.summary : '',
    promos,
    stocking,
  };
  lastAnalysis = result; // cache en mémoire → la page l'affiche sans rappel payant
  return result;
}

// ─── Cache en mémoire de la dernière analyse réussie ────────────────────────
// Permet d'afficher l'analyse du matin sur la page sans relancer un appel payant.
// (Perdu au redémarrage du serveur — le job du matin le repeuple.)
let lastAnalysis: AiAnalysisResult | null = null;

export function getLastAnalysis(): AiAnalysisResult | null {
  return lastAnalysis;
}

// ─── Analyse automatique chaque matin à 05:00 (email aux admins) ────────────
async function analysisRecipients(): Promise<string[]> {
  const env = process.env['AI_ANALYSIS_TO'] || process.env['DAILY_REPORT_TO'];
  if (env) return env.split(',').map((s) => s.trim()).filter(Boolean);
  const admins = await prisma.admin.findMany({ where: { role: 'SUPER_ADMIN' }, select: { email: true } });
  return admins.map((a) => a.email).filter(Boolean);
}

export async function runDailyAiAnalysis(): Promise<void> {
  const result = await runAiAnalysis();
  if (!result.available) {
    logger.warn({ error: result.error }, 'Analyse IA du matin : indisponible (clé API ?)');
    return;
  }
  const recipients = await analysisRecipients();
  if (recipients.length === 0) {
    logger.warn('Analyse IA du matin : aucun destinataire (SUPER_ADMIN / AI_ANALYSIS_TO)');
    return;
  }
  const promos = (result.promos ?? []) as Parameters<typeof sendAiAnalysisEmail>[1]['promos'];
  const stocking = (result.stocking ?? []) as Parameters<typeof sendAiAnalysisEmail>[1]['stocking'];
  for (const to of recipients) {
    await sendAiAnalysisEmail(to, { generatedAt: result.generatedAt, summary: result.summary, promos, stocking });
  }
  logger.info({ promos: promos.length, stocking: stocking.length, recipients: recipients.length }, 'Analyse IA du matin envoyée');
}

/** Planifie l'analyse IA chaque matin à l'heure configurée, puis se reprogramme. */
let dailyTimer: NodeJS.Timeout | null = null;

async function scheduleNextAiAnalysis(): Promise<void> {
  if (dailyTimer) {
    clearTimeout(dailyTimer);
    dailyTimer = null;
  }
  const { hour } = await getAiConfig();
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  dailyTimer = setTimeout(() => {
    runDailyAiAnalysis().catch((e) => logger.error({ err: e instanceof Error ? e.message : e }, 'Analyse IA du matin : échec'));
    void scheduleNextAiAnalysis();
  }, next.getTime() - now.getTime());
  logger.info({ next: next.toISOString(), hour }, 'Analyse IA du matin planifiée');
}

export function scheduleDailyAiAnalysis(): void {
  void scheduleNextAiAnalysis();
}

/** Reprogramme l'analyse après un changement d'heure dans l'admin. */
export function rescheduleDailyAiAnalysis(): void {
  void scheduleNextAiAnalysis();
}
