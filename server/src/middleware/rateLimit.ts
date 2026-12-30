import { Request, Response, NextFunction } from 'express';

/**
 * Limiteur de débit en mémoire (anti brute-force). Suffisant pour un déploiement
 * mono-processus (pm2 sans cluster). Chaque « bucket » compte les tentatives sur
 * une fenêtre glissante par clé (IP, ou email/contact pour cibler le brute-force
 * d'OTP indépendamment de l'IP).
 */
interface Bucket {
  count: number;
  resetAt: number;
}

interface RateLimitOptions {
  windowMs: number;
  max: number;
  /** Clé de regroupement. Par défaut l'IP. */
  key?: (req: Request) => string;
  message?: string;
}

export function rateLimit(opts: RateLimitOptions) {
  const { windowMs, max } = opts;
  const keyFn = opts.key ?? ((req: Request) => req.ip ?? 'unknown');
  const message = opts.message ?? 'Trop de tentatives. Réessayez dans quelques minutes.';
  const buckets = new Map<string, Bucket>();

  // Purge périodique des buckets expirés (évite une fuite mémoire).
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, b] of buckets) {
      if (b.resetAt <= now) buckets.delete(k);
    }
  }, windowMs);
  // Ne bloque pas l'arrêt du process.
  if (typeof timer.unref === 'function') timer.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const k = keyFn(req);
    let b = buckets.get(k);
    if (!b || b.resetAt <= now) {
      b = { count: 0, resetAt: now + windowMs };
      buckets.set(k, b);
    }
    b.count++;
    if (b.count > max) {
      const retryAfter = Math.ceil((b.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ error: message });
      return;
    }
    next();
  };
}

/** Normalise une valeur de contact (email/téléphone) issue du body pour servir de clé. */
function contactKey(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : 'unknown';
}

// ── Limiteurs prêts à l'emploi ──────────────────────────────────────────────

// Connexions (admin + user) : clé = IP + email. Raison : plusieurs utilisateurs
// derrière une MÊME IP publique (NAT d'entreprise) ne doivent PAS se partager le
// quota (sinon ils se bloquent mutuellement). On limite donc « cette IP essayant
// CE compte » → protège du brute-force d'un compte sans pénaliser les collègues,
// et empêche un attaquant de bloquer le compte d'une victime (IP différente =
// bucket différent).
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  key: (req) => `login:${req.ip ?? 'unknown'}:${contactKey(req.body?.email)}`,
  message: 'Trop de tentatives de connexion. Réessayez dans 15 minutes.',
});

// Envoi d'OTP / inscription : par contact (anti-spam d'emails + anti-énumération).
export const otpRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  key: (req) => `otp-req:${contactKey(req.body?.contact ?? req.body?.email)}`,
  message: 'Trop de demandes de code. Réessayez dans quelques minutes.',
});

// Vérification d'OTP : par contact. CRITIQUE — borne le brute-force d'un code à
// 6 chiffres (5 essais / 10 min, quelle que soit l'IP).
export const otpVerifyLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 5,
  key: (req) => `otp-verify:${contactKey(req.body?.contact ?? req.body?.email)}`,
  message: 'Trop de tentatives. Demandez un nouveau code.',
});
