import { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../utils/prisma';
import { getFridgeMeta } from '../services/fridges';
import { markSeen, markTpe, getStatus } from '../services/fridgeStatus';
import { setLockers, getLockers, removeLocker } from '../services/fridgeLockers';
import { enqueueCommand, drainCommands } from '../services/remoteCommands';
import { scheduleNewDishNotification, flushNewDishNotifications } from '../services/newDishNotifier';
import { creditPurchaseByCode } from '../services/loyalty.service';
import { recordTemperature, listReadings, readingStats } from '../services/temperatureHistory';

const round2 = (n: number) => Math.round(n * 100) / 100;

const SUPPORTED_LANGS = new Set(['en', 'es', 'pt', 'de', 'it']);

function parseLang(query: unknown): string {
  if (typeof query !== 'string') return 'fr';
  const code = query.toLowerCase().split('-')[0];
  return SUPPORTED_LANGS.has(code) ? code : 'fr';
}

// Charge tout le stock en base et le regroupe par frigo (une seule requête, pas de N+1).
async function stockByFridge(lang: string): Promise<Map<string, ReturnType<typeof toDishEntry>[]>> {
  const stocks = await prisma.fridgeStock.findMany({
    include: {
      dish: {
        select: {
          id: true,
          name: true,
          category: true,
          description: true,
          price: true,
          allergens: true,
          dlcDays: true,
          isActive: true,
          isVegetarian: true,
          meatOrigin: true,
          imageMimeType: true,
          updatedAt: true,
          translations: {
            where: { language: lang },
            select: { name: true, description: true },
          },
        },
      },
    },
  });

  // Note moyenne par plat (toutes périodes) — l'app n'affiche que si ≥ 4,5.
  const ratings = await prisma.review.groupBy({
    by: ['dishId'],
    _avg: { rating: true },
    _count: { rating: true },
  });
  const ratingMap = new Map(ratings.map((r) => [r.dishId, r]));

  const map = new Map<string, ReturnType<typeof toDishEntry>[]>();
  for (const stock of stocks) {
    if (!stock.dish.isActive) continue;
    const list = map.get(stock.frigoId) ?? [];
    list.push(toDishEntry(stock, ratingMap.get(stock.dish.id)));
    map.set(stock.frigoId, list);
  }
  return map;
}

function toDishEntry(
  stock: {
    id: string;
    quantity: number;
    expiryDate: Date | null;
    promoPercent: number | null;
    dish: {
      id: string;
      name: string;
      category: string;
      description: string | null;
      price: number;
      allergens: unknown; // JSON (tableau de chaînes) en MySQL
      dlcDays: number | null;
      isVegetarian: boolean;
      meatOrigin: string | null;
      imageMimeType: string | null;
      updatedAt: Date;
      translations: { name: string; description: string | null }[];
    };
  },
  rating?: { _avg: { rating: number | null }; _count: { rating: number } },
) {
  const { dish } = stock;
  const t = dish.translations[0];
  const displayName = t?.name ?? dish.name;
  const displayDescription = t !== undefined ? t.description : dish.description;

  const finalPrice =
    stock.promoPercent && stock.promoPercent > 0
      ? round2(dish.price * (1 - stock.promoPercent / 100))
      : dish.price;
  return {
    id: dish.id,
    stockId: stock.id,
    name: displayName,
    category: dish.category,
    description: displayDescription,
    price: dish.price,
    allergens: Array.isArray(dish.allergens) ? (dish.allergens as string[]) : [],
    dlcDays: dish.dlcDays,
    stock: stock.quantity,
    expiryDate: stock.expiryDate,
    promoPercent: stock.promoPercent,
    finalPrice,
    hasImage: dish.imageMimeType != null,
    isVegetarian: dish.isVegetarian,
    meatOrigin: dish.meatOrigin,
    // Note moyenne (arrondie au dixième) + nombre d'avis. L'app masque si < 4,5.
    rating: rating && rating._avg.rating != null ? Math.round(rating._avg.rating * 10) / 10 : null,
    ratingCount: rating?._count.rating ?? 0,
    updatedAt: dish.updatedAt.toISOString(),
  };
}

interface FridgeRow {
  id: string;
  name: string;
  serialNumber: string | null;
  location: string | null;
  teamviewerId: string | null;
  teamviewerPassword: string | null;
}

// Carte des casiers REMPLIS remontée par la borne, enrichie du nom du plat
// (résolu depuis le stock déjà chargé). Triée board puis n° de casier.
function buildLockers(frigoId: string, dishes: ReturnType<typeof toDishEntry>[]) {
  const nameById = new Map(dishes.map((d) => [d.id, d.name]));
  return getLockers(frigoId)
    .map((l) => ({
      board: l.board,
      boxNumber: l.boxNumber,
      dishId: l.dishId,
      dishName: nameById.get(l.dishId) ?? l.dishId,
      state: l.state,
    }))
    .sort((a, b) => a.board.localeCompare(b.board) || a.boxNumber - b.boxNumber);
}

// includePrivate = true uniquement pour l'admin (identifiants TeamViewer sensibles).
function buildFridge(f: FridgeRow, dishes: ReturnType<typeof toDishEntry>[], includePrivate = false) {
  const st = getStatus(f.id);
  return {
    id: f.id,
    name: f.name,
    serialNumber: f.serialNumber,
    location: f.location,
    ...(includePrivate
      ? {
          teamviewerId: f.teamviewerId,
          teamviewerPassword: f.teamviewerPassword,
          tpeOk: st.tpeOk,
          tpeDetail: st.tpeDetail,
          tpeAt: st.tpeAt,
          lockers: buildLockers(f.id, dishes),
        }
      : {}),
    online: st.online,
    temperature: st.temperature,
    lastSync: st.lastSync,
    dishes,
  };
}

// GET /api/v1/admin/frigos  &  GET /api/v1/public/frigos
export async function listFridges(req: Request, res: Response): Promise<void> {
  const isAdmin = req.baseUrl.includes('/admin');
  const lang = parseLang(req.query['lang']);
  const byFridge = await stockByFridge(lang);
  const fridges = await prisma.fridge.findMany({ orderBy: { name: 'asc' } });
  res.json({ fridges: fridges.map((f) => buildFridge(f, byFridge.get(f.id) ?? [], isAdmin)) });
}

// GET /api/v1/admin/frigos/:id  &  GET /api/v1/public/frigos/:id
export async function getFridge(req: Request, res: Response): Promise<void> {
  const id = req.params['id'] as string;
  const meta = await getFridgeMeta(id);
  if (!meta) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  const isAdmin = req.baseUrl.includes('/admin');
  const lang = parseLang(req.query['lang']);
  const byFridge = await stockByFridge(lang);
  res.json({ fridge: buildFridge(meta, byFridge.get(meta.id) ?? [], isAdmin) });
}

// ── CRUD frigo (admin) ──────────────────────────────────────────────────────
const fridgeSchema = z.object({
  name: z.string().min(1).max(120),
  serialNumber: z.string().max(80).nullable().optional(),
  location: z.string().max(200).nullable().optional(),
  teamviewerId: z.string().max(120).nullable().optional(),
  teamviewerPassword: z.string().max(120).nullable().optional(),
});

// POST /api/v1/admin/frigos
export async function createFridge(req: Request, res: Response): Promise<void> {
  const parsed = fridgeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const fridge = await prisma.fridge.create({ data: parsed.data });
  res.status(201).json({ fridge });
}

// PATCH /api/v1/admin/frigos/:id
export async function updateFridge(req: Request, res: Response): Promise<void> {
  const id = req.params['id'] as string;
  if (!(await getFridgeMeta(id))) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  const parsed = fridgeSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const fridge = await prisma.fridge.update({ where: { id }, data: parsed.data });
  res.json({ fridge });
}

// DELETE /api/v1/admin/frigos/:id (+ son stock)
export async function deleteFridge(req: Request, res: Response): Promise<void> {
  const id = req.params['id'] as string;
  if (!(await getFridgeMeta(id))) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  await prisma.fridgeStock.deleteMany({ where: { frigoId: id } });
  await prisma.fridge.delete({ where: { id } });
  res.status(204).send();
}

// Snapshot de stock envoyé par la borne (1 entrée par plat encore présent).
const stockSyncSchema = z.object({
  stocks: z.array(
    z.object({
      dishId: z.string().min(1),
      quantity: z.number().int().min(0),
    }),
  ),
});

// POST /api/v1/public/frigos/:id/stock
// La borne pousse l'inventaire réel (nombre de casiers remplis par plat). On met
// à jour les quantités du frigo et on remet à 0 les plats absents du snapshot
// (vendus / retirés) → l'app web client reflète le stock réel de la borne.
export async function syncFridgeStock(req: Request, res: Response): Promise<void> {
  const meta = await getFridgeMeta(req.params['id'] as string);
  if (!meta) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  const fid = meta.id;

  // Protection optionnelle : si KIOSK_API_KEY est défini, exiger l'en-tête.
  const expectedKey = process.env['KIOSK_API_KEY'];
  if (expectedKey && req.header('x-kiosk-key') !== expectedKey) {
    res.status(401).json({ error: 'Clé borne invalide' });
    return;
  }

  const parsed = stockSyncSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const { stocks } = parsed.data;

  // On ne garde que les plats existants (contrainte de clé étrangère).
  const known = await prisma.dish.findMany({
    where: { id: { in: stocks.map((s) => s.dishId) } },
    select: { id: true },
  });
  const valid = new Set(known.map((d) => d.id));
  const toApply = stocks.filter((s) => valid.has(s.dishId));

  for (const s of toApply) {
    await prisma.fridgeStock.upsert({
      where: { frigoId_dishId: { frigoId: fid, dishId: s.dishId } },
      create: { frigoId: fid, dishId: s.dishId, quantity: s.quantity },
      update: { quantity: s.quantity },
    });
  }

  // Plats de ce frigo absents du snapshot → stock épuisé.
  await prisma.fridgeStock.updateMany({
    where: { frigoId: fid, dishId: { notIn: toApply.map((s) => s.dishId) } },
    data: { quantity: 0 },
  });

  markSeen(fid); // la borne s'est manifestée → frigo « en ligne »
  res.json({ ok: true, updated: toApply.length });
}

// ── Remontée de la carte des casiers (borne → serveur) ──────────────────────
// La borne connaît la correspondance casier → plat (board + n°). Elle la pousse
// ici pour que l'admin puisse lister les casiers remplis et les ouvrir à distance.
const lockersSyncSchema = z.object({
  lockers: z.array(
    z.object({
      board: z.string().min(1).max(1),
      boxNumber: z.number().int().min(1).max(64),
      dishId: z.string().min(1),
      state: z.string().max(20).optional(),
    }),
  ),
});

// POST /api/v1/public/frigos/:id/lockers
export async function syncFridgeLockers(req: Request, res: Response): Promise<void> {
  const meta = await getFridgeMeta(req.params['id'] as string);
  if (!meta) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  const expectedKey = process.env['KIOSK_API_KEY'];
  if (expectedKey && req.header('x-kiosk-key') !== expectedKey) {
    res.status(401).json({ error: 'Clé borne invalide' });
    return;
  }
  const parsed = lockersSyncSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  setLockers(
    meta.id,
    parsed.data.lockers.map((l) => ({
      board: l.board,
      boxNumber: l.boxNumber,
      dishId: l.dishId,
      state: l.state ?? 'idle',
    })),
  );
  markSeen(meta.id);
  res.json({ ok: true, count: parsed.data.lockers.length });
}

// ── Remontée de la carte complète (borne → serveur) ─────────────────────────
// La borne est la source de vérité : elle pousse toute sa carte (plats + prix +
// DLC + stock + images). On upsert le catalogue et le stock du frigo, puis on
// retire les plats absents → l'app web affiche exactement la carte de la borne.
const menuSyncSchema = z.object({
  dishes: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1).max(200),
      category: z.string().max(80).nullable().optional(),
      description: z.string().nullable().optional(),
      price: z.number().int().min(0), // centimes
      allergens: z.array(z.string()).default([]),
      dlcDays: z.number().int().nullable().optional(),
      expiryDate: z.string().nullable().optional(),
      quantity: z.number().int().min(0),
      image: z.object({ base64: z.string(), mime: z.string() }).nullable().optional(),
    }),
  ),
});

// POST /api/v1/public/frigos/:id/menu
export async function syncFridgeMenu(req: Request, res: Response): Promise<void> {
  const meta = await getFridgeMeta(req.params['id'] as string);
  if (!meta) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  const fid = meta.id;
  const expectedKey = process.env['KIOSK_API_KEY'];
  if (expectedKey && req.header('x-kiosk-key') !== expectedKey) {
    res.status(401).json({ error: 'Clé borne invalide' });
    return;
  }
  const parsed = menuSyncSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const { dishes } = parsed.data;

  // État avant mise à jour → sert à repérer les plats réellement nouveaux.
  const before = await prisma.fridgeStock.findMany({
    where: { frigoId: fid },
    select: { dishId: true },
  });
  const beforeIds = new Set(before.map((s) => s.dishId));

  for (const d of dishes) {
    const base = {
      name: d.name,
      category: d.category ?? 'Autre',
      description: d.description ?? null,
      price: d.price / 100, // centimes → euros
      allergens: d.allergens ?? [],
      dlcDays: d.dlcDays ?? null,
    };
    // L'ADMIN est la source de vérité du contenu (nom, catégorie, prix, photo,
    // description, allergènes). La borne ne fait que BOOTSTRAP un plat nouvellement
    // ajouté physiquement (create) ; sur un plat déjà connu, elle ne réécrit RIEN
    // (`update: {}`) → plus de divergence (catégorie corrompue, vieux prix/photo).
    await prisma.dish.upsert({
      where: { id: d.id },
      create: { id: d.id, ...base, isActive: true },
      update: {},
    });
    await prisma.fridgeStock.upsert({
      where: { frigoId_dishId: { frigoId: fid, dishId: d.id } },
      create: {
        frigoId: fid,
        dishId: d.id,
        quantity: d.quantity,
        expiryDate: d.expiryDate ? new Date(d.expiryDate) : null,
      },
      update: {
        quantity: d.quantity,
        expiryDate: d.expiryDate ? new Date(d.expiryDate) : null,
      },
    });
  }

  // Plats de ce frigo absents de la carte poussée → on les retire (web = borne).
  // Garde-fou : on ne purge que si la borne a réellement envoyé des plats.
  if (dishes.length > 0) {
    await prisma.fridgeStock.deleteMany({
      where: { frigoId: fid, dishId: { notIn: dishes.map((d) => d.id) } },
    });
  }

  markSeen(fid);

  // Notification automatique « nouveau plat » : REGROUPÉE. Pendant que le livreur
  // garnit le frigo, on n'envoie pas une notif par plat — on accumule et on envoie
  // UNE seule notif 20 min après le dernier ajout (voir newDishNotifier). Le garde-fou
  // `beforeIds.size > 0` évite d'alerter lors du tout premier garnissage du frigo.
  if (beforeIds.size > 0) {
    const added = dishes.filter((d) => !beforeIds.has(d.id));
    if (added.length > 0) {
      scheduleNewDishNotification(fid, meta.name, added.map((d) => ({ id: d.id, name: d.name })));
    }
  }

  res.json({ ok: true, count: dishes.length });
}

// POST /api/v1/public/frigos/:id/flush-notifications — la borne demande l'envoi
// immédiat de la notif « nouveaux plats » en attente (le livreur quitte l'admin).
export async function flushFridgeNotifications(req: Request, res: Response): Promise<void> {
  const meta = await getFridgeMeta(req.params['id'] as string);
  if (!meta) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  const expectedKey = process.env['KIOSK_API_KEY'];
  if (expectedKey && req.header('x-kiosk-key') !== expectedKey) {
    res.status(401).json({ error: 'Clé borne invalide' });
    return;
  }
  res.json({ ok: true });
  // Envoi après la réponse (fire-and-forget) — ne bloque pas la borne.
  void flushNewDishNotifications(meta.id).catch(() => {});
}

// ── Remontée de l'état TPE (borne → serveur, visible à distance) ─────────────
const statusSchema = z.object({
  tpeOk: z.boolean(),
  tpeDetail: z.string().max(200).optional(),
  temperature: z.number().optional(),
});

// POST /api/v1/public/frigos/:id/status — la borne remonte l'état du TPE.
export async function recordFridgeStatus(req: Request, res: Response): Promise<void> {
  const meta = await getFridgeMeta(req.params['id'] as string);
  if (!meta) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  const expectedKey = process.env['KIOSK_API_KEY'];
  if (expectedKey && req.header('x-kiosk-key') !== expectedKey) {
    res.status(401).json({ error: 'Clé borne invalide' });
    return;
  }
  const parsed = statusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const { tpeOk, tpeDetail, temperature } = parsed.data;
  markTpe(meta.id, tpeOk, tpeDetail ?? null);
  if (typeof temperature === 'number') {
    markSeen(meta.id, temperature);
    // Historisation HACCP (throttlée 10 min, bornée) : la borne ne remonte la
    // température qu'en mode « Réel », donc seuls des relevés réels arrivent ici.
    recordTemperature(meta.id, temperature);
  }
  res.json({ ok: true });
}

// Parse une date ISO depuis une query ; renvoie undefined si absente/invalide.
function parseDateParam(v: unknown): Date | undefined {
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

// GET /api/v1/admin/frigos/:id/temperatures — stats + relevés (JSON, pour l'écran admin).
export async function getTemperatureHistory(req: Request, res: Response): Promise<void> {
  const meta = await getFridgeMeta(req.params['id'] as string);
  if (!meta) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  const from = parseDateParam(req.query['from']);
  const to = parseDateParam(req.query['to']);
  const [stats, readings] = await Promise.all([
    readingStats(meta.id, from, to),
    listReadings(meta.id, from, to),
  ]);
  res.json({ stats, readings });
}

// GET /api/v1/admin/frigos/:id/temperatures.csv — export CSV (traçabilité HACCP).
export async function exportTemperaturesCsv(req: Request, res: Response): Promise<void> {
  const meta = await getFridgeMeta(req.params['id'] as string);
  if (!meta) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  const from = parseDateParam(req.query['from']);
  const to = parseDateParam(req.query['to']);
  const readings = await listReadings(meta.id, from, to);

  const fmt = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Europe/Paris',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });

  // Séparateur « ; » (Excel FR) + virgule décimale française. BOM UTF-8 pour les accents.
  const header = 'Date et heure (Europe/Paris);Temperature (°C)';
  const lines = readings.map((r) => `${fmt.format(r.recordedAt)};${r.temperature.toFixed(1).replace('.', ',')}`);
  const csv = '\uFEFF' + [header, ...lines].join('\r\n') + '\r\n';

  const safeName = (meta.name || 'frigo').replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40);
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="temperatures_${safeName}_${stamp}.csv"`);
  res.send(csv);
}

// ── Remontée des ventes (borne → serveur) ───────────────────────────────────
const saleSchema = z.object({
  dishId: z.string().min(1),
  amount: z.number().int().min(0),
  mode: z.enum(['paid', 'free']).default('paid'),
  soldAt: z.string().optional(),
  board: z.string().min(1).max(1).optional(), // carte du casier vendu
  boxNumber: z.number().int().min(0).max(64).optional(), // n° de casier
  loyaltyCode: z.string().trim().regex(/^\d{5}$/).optional(), // code fidélité saisi à la borne
});

// POST /api/v1/public/frigos/:id/sales — la borne remonte une vente.
export async function recordSale(req: Request, res: Response): Promise<void> {
  const meta = await getFridgeMeta(req.params['id'] as string);
  if (!meta) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  const expectedKey = process.env['KIOSK_API_KEY'];
  if (expectedKey && req.header('x-kiosk-key') !== expectedKey) {
    res.status(401).json({ error: 'Clé borne invalide' });
    return;
  }
  const parsed = saleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const { dishId, amount, mode, soldAt, board, boxNumber, loyaltyCode } = parsed.data;
  const sale = await prisma.sale.create({
    data: {
      frigoId: meta.id, dishId, amount, mode,
      board: board ?? null, boxNumber: boxNumber ?? null,
      soldAt: soldAt ? new Date(soldAt) : new Date(),
    },
  });
  markSeen(meta.id);

  // Fidélité : si le client a saisi son code et que c'est un achat payant, on crédite ses points.
  let loyalty = null;
  if (loyaltyCode && mode === 'paid' && amount > 0) {
    try {
      loyalty = await creditPurchaseByCode(loyaltyCode, amount, meta.id, dishId);
    } catch {
      // La fidélité ne doit jamais faire échouer l'enregistrement de la vente.
    }
  }
  res.status(201).json({ sale, loyalty });
}

// ── Ouverture/fermeture à distance des casiers ──────────────────────────────
const remoteCmdSchema = z.object({
  board: z.string().min(1).max(1).default('A'),
  boxNumber: z.number().int().min(0).max(32).default(0),
  action: z.enum(['open', 'close_all']).default('open'),
});

// POST /api/v1/admin/frigos/:id/commands — l'opérateur empile une commande.
export async function queueFridgeCommand(req: Request, res: Response): Promise<void> {
  const meta = await getFridgeMeta(req.params['id'] as string);
  if (!meta) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  const parsed = remoteCmdSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const cmd = enqueueCommand({ frigoId: meta.id, ...parsed.data });
  res.status(201).json({ command: cmd });
}

// POST /api/v1/admin/frigos/:id/empty — « Vider » : remet tout le stock de la
// machine à zéro (quantités à 0 + retire les promos). N'ouvre rien physiquement
// (le bouton « Ouvrir » existe déjà par casier).
export async function emptyFridgeStock(req: Request, res: Response): Promise<void> {
  const meta = await getFridgeMeta(req.params['id'] as string);
  if (!meta) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  const result = await prisma.fridgeStock.updateMany({
    where: { frigoId: meta.id },
    data: { quantity: 0, promoPercent: null },
  });
  res.json({ emptied: result.count });
}

// POST /api/v1/admin/frigos/:id/lockers/empty — « Vider » le CONTENU d'un seul
// casier : on retire ce casier de la liste des casiers remplis et on décrémente
// de 1 le stock du plat correspondant (1 casier = 1 portion). Le casier physique
// existe toujours. N'ouvre rien. La prochaine remontée de la borne fait foi.
const emptyLockerSchema = z.object({
  board: z.string().min(1).max(1),
  boxNumber: z.number().int().min(1).max(64),
  dishId: z.string().min(1).optional(),
});

export async function emptyFridgeLocker(req: Request, res: Response): Promise<void> {
  const meta = await getFridgeMeta(req.params['id'] as string);
  if (!meta) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  const parsed = emptyLockerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  const { board, boxNumber, dishId } = parsed.data;

  const removed = removeLocker(meta.id, board, boxNumber);

  // Décrémente d'une portion le stock du plat (jamais sous zéro).
  let decremented = 0;
  if (dishId) {
    const result = await prisma.fridgeStock.updateMany({
      where: { frigoId: meta.id, dishId, quantity: { gt: 0 } },
      data: { quantity: { decrement: 1 } },
    });
    decremented = result.count;
  }

  res.json({ removed, decremented });
}

// GET /api/v1/public/frigos/:id/commands — la borne récupère (et vide) ses commandes.
export async function pullFridgeCommands(req: Request, res: Response): Promise<void> {
  const meta = await getFridgeMeta(req.params['id'] as string);
  if (!meta) {
    res.status(404).json({ error: 'Frigo introuvable' });
    return;
  }
  const expectedKey = process.env['KIOSK_API_KEY'];
  if (expectedKey && req.header('x-kiosk-key') !== expectedKey) {
    res.status(401).json({ error: 'Clé borne invalide' });
    return;
  }
  // La borne interroge cet endpoint toutes les 3 s : c'est notre « heartbeat ».
  // → le frigo reste « en ligne » tant qu'il est joignable, même sans vente.
  markSeen(meta.id);
  res.json({ commands: drainCommands(meta.id) });
}
