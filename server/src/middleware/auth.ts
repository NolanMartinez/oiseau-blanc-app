import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../utils/prisma';

export interface AdminPayload {
  id: string;
  email: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'LIVREUR';
}

declare global {
  namespace Express {
    interface Request {
      admin?: AdminPayload;
    }
  }
}

/**
 * Vérifie le Bearer token de la requête et renvoie l'admin correspondant,
 * lu DEPUIS LA BASE, ou `null` si le token est absent / invalide / d'un autre
 * type / révoqué.
 *
 * SÉCURITÉ — ne JAMAIS assouplir :
 *  - On n'accepte QUE les tokens d'administration (`type: 'admin'`). Les tokens
 *    abonnés (`type: 'subscriber'`) sont signés avec le même JWT_SECRET ; sans
 *    ce contrôle, n'importe quel compte public pouvait se faire passer pour un
 *    admin (faille de montée de privilèges).
 *  - L'admin doit toujours exister en base (révocation immédiate d'un compte
 *    supprimé, même si son token n'est pas encore expiré).
 *  - Le rôle provient de la BASE, pas du token : un changement de rôle prend
 *    effet immédiatement et le rôle n'est pas « usurpable » via le token.
 */
export async function resolveAdmin(req: Request): Promise<AdminPayload | null> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;

  const token = header.slice(7);

  let payload: jwt.JwtPayload & { id?: unknown; type?: unknown };
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET!);
    if (typeof decoded === 'string') return null;
    payload = decoded;
  } catch {
    return null;
  }

  if (payload.type !== 'admin' || typeof payload.id !== 'string') return null;

  const admin = await prisma.admin.findUnique({
    where: { id: payload.id },
    select: { id: true, email: true, role: true },
  });
  if (!admin) return null;

  return { id: admin.id, email: admin.email, role: admin.role as AdminPayload['role'] };
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const admin = await resolveAdmin(req);
    if (!admin) {
      res.status(401).json({ error: 'Token invalide ou expiré' });
      return;
    }
    req.admin = admin;
    next();
  } catch {
    res.status(500).json({ error: 'Erreur serveur' });
  }
}

export function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.admin?.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Accès réservé au super admin' });
    return;
  }
  next();
}
