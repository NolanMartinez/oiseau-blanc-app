import { Request, Response, NextFunction } from 'express';
import { resolveAdmin } from './auth';

// Routes livreur : accessibles aux comptes LIVREUR, ADMIN et SUPER_ADMIN.
// Même socle de vérification que requireAuth (token `type: 'admin'` + admin
// existant en base + rôle lu depuis la base), donc les tokens abonnés ne
// peuvent pas passer ici non plus.
const ALLOWED_ROLES = ['SUPER_ADMIN', 'ADMIN', 'LIVREUR'] as const;

export async function requireDelivery(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const admin = await resolveAdmin(req);
    if (!admin) {
      res.status(401).json({ error: 'Token invalide ou expiré' });
      return;
    }
    if (!ALLOWED_ROLES.includes(admin.role)) {
      res.status(403).json({ error: 'Accès non autorisé' });
      return;
    }
    req.admin = admin;
    next();
  } catch {
    res.status(500).json({ error: 'Erreur serveur' });
  }
}
