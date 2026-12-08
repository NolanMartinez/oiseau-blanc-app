import { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../utils/prisma';

const subscribeSchema = z.object({
  email: z.string().email().optional(),
  phone: z.string().min(6).optional(),
  consent_email: z.boolean().default(false),
  consent_push: z.boolean().default(false),
}).refine((data) => data.email || data.phone, {
  message: 'Un email ou un numéro de téléphone est requis',
});

// POST /api/v1/public/subscribe
export async function subscribe(req: Request, res: Response): Promise<void> {
  const result = subscribeSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.flatten() });
    return;
  }

  const { email, phone, consent_email, consent_push } = result.data;

  // Vérifie si l'email existe déjà
  if (email) {
    const existing = await prisma.subscriber.findUnique({ where: { email } });
    if (existing) {
      // Met à jour les consentements si déjà inscrit
      const updated = await prisma.subscriber.update({
        where: { email },
        data: { consentEmail: consent_email, consentPush: consent_push, phone: phone ?? existing.phone },
        select: { id: true, email: true, phone: true, consentEmail: true, consentPush: true },
      });
      res.json({ message: 'Préférences mises à jour', subscriber: updated });
      return;
    }
  }

  const subscriber = await prisma.subscriber.create({
    data: {
      email,
      phone,
      consentEmail: consent_email,
      consentPush: consent_push,
    },
    select: { id: true, email: true, phone: true, consentEmail: true, consentPush: true },
  });

  res.status(201).json({ message: 'Inscription réussie', subscriber });
}

// GET /api/v1/admin/subscribers
export async function listSubscribers(req: Request, res: Response): Promise<void> {
  const page = Math.max(1, parseInt(req.query['page'] as string) || 1);
  const limit = 20;
  const skip = (page - 1) * limit;

  const [subscribers, total] = await Promise.all([
    prisma.subscriber.findMany({
      skip,
      take: limit,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        email: true,
        phone: true,
        favoriId: true,
        consentEmail: true,
        consentPush: true,
        loyaltyPoints: true,
        loyaltyCode: true,
        createdAt: true,
        _count: { select: { reviews: true } },
      },
    }),
    prisma.subscriber.count(),
  ]);

  // Résout le nom du frigo favori (favoriId → fridge.name). Pas de relation Prisma
  // déclarée sur favoriId, donc on charge les frigos référencés en une requête.
  const favIds = [...new Set(subscribers.map((s) => s.favoriId).filter((v): v is string => !!v))];
  const fridges = favIds.length
    ? await prisma.fridge.findMany({ where: { id: { in: favIds } }, select: { id: true, name: true } })
    : [];
  const nameById = new Map(fridges.map((f) => [f.id, f.name]));
  const withFavori = subscribers.map((s) => ({
    ...s,
    favoriName: s.favoriId ? nameById.get(s.favoriId) ?? null : null,
  }));

  res.json({ subscribers: withFavori, total, page, pages: Math.ceil(total / limit) });
}

// Supprime des abonnés ET toutes leurs données liées (avis, réponses sondages/votes,
// historique + points de fidélité, achats). On supprime les dépendances
// explicitement : certaines relations n'ont pas de ON DELETE CASCADE, et le schéma
// prod a été appliqué à la main (FK pas garanties). Tout dans une transaction.
async function deleteSubscribersByIds(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  await prisma.$transaction([
    prisma.review.deleteMany({ where: { subscriberId: { in: ids } } }),
    prisma.preferenceResponse.deleteMany({ where: { subscriberId: { in: ids } } }),
    prisma.menuVoteResponse.deleteMany({ where: { subscriberId: { in: ids } } }),
    prisma.loyaltyEntry.deleteMany({ where: { subscriberId: { in: ids } } }),
    prisma.purchase.deleteMany({ where: { subscriberId: { in: ids } } }),
    prisma.subscriber.deleteMany({ where: { id: { in: ids } } }),
  ]);
  return ids.length;
}

// DELETE /api/v1/admin/subscribers/:id
export async function deleteSubscriber(req: Request, res: Response): Promise<void> {
  const id = req.params['id'] as string;
  await deleteSubscribersByIds([id]);
  res.status(204).send();
}

// GET /api/v1/admin/subscribers/by-fridge — récap du nombre d'abonnés par machine
// (frigo favori), + le total sans frigo favori. Sert au bandeau de la page abonnés.
export async function subscribersByFridge(_req: Request, res: Response): Promise<void> {
  const [grouped, fridges, total] = await Promise.all([
    prisma.subscriber.groupBy({ by: ['favoriId'], _count: { _all: true } }),
    prisma.fridge.findMany({ select: { id: true, name: true, location: true } }),
    prisma.subscriber.count(),
  ]);
  const fridgeById = new Map(fridges.map((f) => [f.id, f]));

  const groups = grouped
    .filter((g): g is typeof g & { favoriId: string } => !!g.favoriId)
    .map((g) => {
      const f = fridgeById.get(g.favoriId);
      return {
        frigoId: g.favoriId,
        frigoName: f?.name ?? '(machine supprimée)',
        location: f?.location ?? null,
        count: g._count._all,
      };
    })
    .sort((a, b) => b.count - a.count);

  const withoutFavorite = grouped.find((g) => !g.favoriId)?._count._all ?? 0;

  res.json({ total, groups, withoutFavorite });
}

// DELETE /api/v1/admin/subscribers/by-fridge/:frigoId — supprime TOUS les abonnés
// dont le frigo favori est cette machine (+ leurs données : fidélité, avis, etc.).
// Usage : on déplace une machine d'un site à un autre → on repart de zéro.
export async function deleteSubscribersByFridge(req: Request, res: Response): Promise<void> {
  const frigoId = req.params['frigoId'] as string;
  const subs = await prisma.subscriber.findMany({
    where: { favoriId: frigoId },
    select: { id: true },
  });
  const deleted = await deleteSubscribersByIds(subs.map((s) => s.id));
  res.json({ deleted });
}

// GET /api/v1/admin/subscribers/export
export async function exportSubscribers(_req: Request, res: Response): Promise<void> {
  const subscribers = await prisma.subscriber.findMany({
    orderBy: { createdAt: 'desc' },
    select: { email: true, phone: true, consentEmail: true, consentPush: true, loyaltyCode: true, loyaltyPoints: true, createdAt: true },
  });

  const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const header = ['Email', 'Téléphone', 'Consent Email', 'Consent Push', 'Code fidélité', 'Points', 'Inscrit le'].map(escape).join(',');
  const rows = subscribers.map((s) =>
    [
      s.email ?? '',
      s.phone ?? '',
      s.consentEmail ? 'Oui' : 'Non',
      s.consentPush ? 'Oui' : 'Non',
      s.loyaltyCode ?? '',
      String(s.loyaltyPoints),
      new Date(s.createdAt).toLocaleDateString('fr-FR'),
    ].map(escape).join(','),
  );

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="abonnes.csv"');
  res.send('\uFEFF' + [header, ...rows].join('\r\n'));
}
