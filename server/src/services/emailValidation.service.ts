import { promises as dns } from 'dns';
import { logger } from '../utils/logger';

// ─── Validation d'email « réelle » ──────────────────────────────────────────────
//
// Le format est déjà validé par Zod (`z.string().email()`). Ce service va plus loin :
//   1. normalise l'adresse (trim + minuscules)
//   2. détecte et corrige les fautes de frappe sur les domaines courants
//      (gmial.com → gmail.com, hotmial.fr → hotmail.fr, …)
//   3. vérifie via DNS (enregistrements MX, à défaut A) que le domaine peut
//      réellement recevoir des emails — rejette les domaines qui n'existent pas.
//
// ⚠️ Cela ne prouve pas que la boîte mail elle-même existe : c'est le rôle de la
// confirmation par code (OTP) à la création de compte. Les deux se complètent.

/** Normalise une adresse : supprime les espaces et met en minuscules. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

// Domaines les plus fréquents (France + international) pour la détection de typo.
const COMMON_DOMAINS = [
  'gmail.com',
  'hotmail.com',
  'hotmail.fr',
  'outlook.com',
  'outlook.fr',
  'live.fr',
  'live.com',
  'yahoo.com',
  'yahoo.fr',
  'icloud.com',
  'me.com',
  'orange.fr',
  'wanadoo.fr',
  'free.fr',
  'sfr.fr',
  'laposte.net',
  'bbox.fr',
  'gmx.fr',
  'aol.com',
  'protonmail.com',
  'proton.me',
];

/** Distance de Levenshtein entre deux chaînes (petites chaînes uniquement). */
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j]!;
  }
  return prev[n]!;
}

/**
 * Propose une correction si le domaine ressemble à un domaine courant mal
 * orthographié. Renvoie l'adresse corrigée complète, ou null si rien à suggérer.
 */
export function suggestEmailFix(email: string): string | null {
  const normalized = normalizeEmail(email);
  const at = normalized.lastIndexOf('@');
  if (at < 1) return null;
  const local = normalized.slice(0, at);
  const domain = normalized.slice(at + 1);
  if (!domain || COMMON_DOMAINS.includes(domain)) return null;

  let best: string | null = null;
  let bestDist = Infinity;
  for (const candidate of COMMON_DOMAINS) {
    const dist = levenshtein(domain, candidate);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  // On ne suggère que pour une faute « proche » (1 caractère, ou 2 si le domaine
  // est long) afin d'éviter les faux positifs sur des domaines légitimes rares.
  const threshold = domain.length >= 10 ? 2 : 1;
  if (best && bestDist > 0 && bestDist <= threshold) {
    return `${local}@${best}`;
  }
  return null;
}

/** Exécute une promesse avec un timeout (sinon un DNS lent bloque la requête). */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('dns-timeout')), ms)),
  ]);
}

export interface EmailDomainCheck {
  ok: boolean;
  /** Message d'erreur prêt à afficher si ok === false. */
  reason?: string;
  /** Correction proposée (ex. gmial.com → gmail.com), si détectée. */
  suggestion?: string;
}

/**
 * Vérifie que le domaine de l'email peut recevoir des emails.
 *
 * Stratégie « fail-open » : on ne bloque QUE si le domaine n'existe réellement
 * pas (NXDOMAIN / aucun enregistrement). En cas de problème réseau ou de DNS
 * lent côté serveur, on laisse passer pour ne pas bloquer un utilisateur légitime.
 */
export async function checkEmailDomain(email: string): Promise<EmailDomainCheck> {
  const normalized = normalizeEmail(email);
  const at = normalized.lastIndexOf('@');
  if (at < 1 || at === normalized.length - 1) {
    return { ok: false, reason: 'Adresse email invalide.' };
  }
  const domain = normalized.slice(at + 1);
  const suggestion = suggestEmailFix(normalized) ?? undefined;

  try {
    const mx = await withTimeout(dns.resolveMx(domain), 4000);
    if (mx && mx.length > 0) {
      return { ok: true, suggestion };
    }
    // Pas de MX : certains domaines acceptent le courrier sur leur enregistrement A.
    const a = await withTimeout(dns.resolve(domain), 4000).catch(() => []);
    if (a && a.length > 0) return { ok: true, suggestion };
    return {
      ok: false,
      reason: `Le domaine « ${domain} » ne semble pas pouvoir recevoir d'emails.`,
      suggestion,
    };
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    // Domaine qui n'existe pas (ou aucun enregistrement) → on rejette.
    if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'NXDOMAIN') {
      // On vérifie quand même un enregistrement A au cas où.
      const a = await withTimeout(dns.resolve(domain), 4000).catch(() => []);
      if (a && a.length > 0) return { ok: true, suggestion };
      return {
        ok: false,
        reason: `Le domaine « ${domain} » n'existe pas. Vérifiez l'adresse.`,
        suggestion,
      };
    }
    // Timeout, SERVFAIL, problème réseau… → on ne bloque pas (fail-open).
    logger.warn({ domain, code }, 'Vérification DNS du domaine email impossible — autorisé par défaut');
    return { ok: true, suggestion };
  }
}
