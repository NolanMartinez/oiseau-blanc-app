import { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../utils/prisma';
import { MOCK_FRIDGES } from '../services/bicom.mock';
import type { SubscriberRequest } from '../middleware/userAuth';

const createPurchaseSchema = z.object({
  dishId: z.string().min(1),
  frigoId: z.string().min(1),
});

// POST /public/user/purchases
export async function recordPurchase(req: Request, res: Response): Promise<void> {
  const subscriberId = (req as SubscriberRequest).subscriberId;

  const result = createPurchaseSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.flatten() });
    return;
  }

  const { dishId, frigoId } = result.data;

  // Le plat doit être affecté à ce frigo (modèle FridgeStock)
  const stock = await prisma.fridgeStock.findUnique({
    where: { frigoId_dishId: { frigoId, dishId } },
    include: { dish: { select: { isActive: true } } },
  });
  if (!stock || !stock.dish.isActive) {
    res.status(404).json({ error: 'Plat introuvable dans ce frigo' });
    return;
  }

  const purchase = await prisma.purchase.create({
    data: { subscriberId, dishId, frigoId },
  });

  res.status(201).json({ purchase });
}

// GET /public/user/purchases/review-prompts
// Achats récents (< 72 h) encore NON notés, échantillonnés (~1 sur 5) pour une
// invitation à noter non-invasive quelques heures après l'achat. Déduplication
// par plat. L'app planifie une notification LOCALE à partir de ce résultat.
export async function listReviewPrompts(req: Request, res: Response): Promise<void> {
  const subscriberId = (req as SubscriberRequest).subscriberId;
  const since = new Date(Date.now() - 72 * 60 * 60 * 1000);

  const [purchases, reviewedRows, dishes] = await Promise.all([
    prisma.purchase.findMany({
      where: { subscriberId, purchasedAt: { gte: since } },
      orderBy: { purchasedAt: 'asc' },
    }),
    prisma.review.findMany({ where: { subscriberId }, select: { dishId: true } }),
    prisma.dish.findMany({ select: { id: true, name: true } }),
  ]);

  const reviewed = new Set(reviewedRows.map((r) => r.dishId));
  const dishName = new Map(dishes.map((d) => [d.id, d.name]));

  const seenDish = new Set<string>();
  const prompts: { purchaseId: string; dishId: string; dishName: string; frigoId: string; purchasedAt: string }[] = [];
  for (const p of purchases) {
    if (reviewed.has(p.dishId) || seenDish.has(p.dishId)) continue;
    // Échantillon déterministe ~1/5 basé sur l'id d'achat : stable d'un appel à
    // l'autre (on ne re-tire pas au sort à chaque sondage de l'app).
    const h = [...p.id].reduce((a, c) => a + c.charCodeAt(0), 0);
    if (h % 5 !== 0) continue;
    seenDish.add(p.dishId);
    prompts.push({
      purchaseId: p.id,
      dishId: p.dishId,
      dishName: dishName.get(p.dishId) ?? p.dishId,
      frigoId: p.frigoId,
      purchasedAt: p.purchasedAt.toISOString(),
    });
  }

  res.json({ prompts });
}

// GET /public/user/purchases
export async function listMyPurchases(req: Request, res: Response): Promise<void> {
  const subscriberId = (req as SubscriberRequest).subscriberId;

  const [purchases, reviewedRows, dishes] = await Promise.all([
    prisma.purchase.findMany({
      where: { subscriberId },
      orderBy: { purchasedAt: 'desc' },
    }),
    prisma.review.findMany({
      where: { subscriberId },
      select: { dishId: true },
    }),
    prisma.dish.findMany({ select: { id: true, name: true } }),
  ]);

  const reviewedDishIds = new Set(reviewedRows.map((r) => r.dishId));
  const dishNameMap = new Map(dishes.map((d) => [d.id, d.name]));
  const fridgeNameMap = new Map(MOCK_FRIDGES.map((f) => [f.id, f.name]));

  const enriched = purchases.map((p) => ({
    ...p,
    dishName: dishNameMap.get(p.dishId) ?? p.dishId,
    frigoName: fridgeNameMap.get(p.frigoId) ?? p.frigoId,
    hasReview: reviewedDishIds.has(p.dishId),
  }));

  res.json({ purchases: enriched });
}
