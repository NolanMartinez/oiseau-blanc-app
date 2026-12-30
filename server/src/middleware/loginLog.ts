import { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger';

// ─────────────────────────────────────────────────────────────────────────────
// Log de diagnostic des connexions. Trace l'issue de CHAQUE tentative de login
// (statut HTTP + IP + email). Placé AVANT le rate-limiter dans la chaîne, il
// s'appuie sur res.on('finish') → il capture donc aussi les réponses 429
// (bloquées par le limiteur) et les 500, pas seulement ce qui atteint le handler.
//
// Lecture : `pm2 logs friggo` (filtrer avec `| grep login-diag`).
//   status=429 → rate-limit ; status=500 → bug serveur ;
//   status=200/401 → le serveur a répondu normalement, donc une « erreur » vue
//   côté app vient du client (CORS / TLS / réseau), pas du serveur.
//
// Diagnostic temporaire : à retirer une fois la cause identifiée.
// ─────────────────────────────────────────────────────────────────────────────
export function logLoginOutcome(label: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const email = typeof req.body?.email === 'string' ? req.body.email : '-';
    res.on('finish', () => {
      logger.info(
        { tag: 'login-diag', label, status: res.statusCode, ip: req.ip, email },
        `[login-diag] ${label} status=${res.statusCode} ip=${req.ip} email=${email}`,
      );
    });
    next();
  };
}
