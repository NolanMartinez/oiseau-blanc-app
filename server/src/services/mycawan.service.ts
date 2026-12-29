import { logger } from '../utils/logger';

// ─────────────────────────────────────────────────────────────────────────────
// Client API MyCawan (ex-Netresto) — fonctionnalité d'impression d'étiquettes de
// barquettes (nom + ingrédients + allergènes depuis les fiches techniques du
// module Gestion).
//
// Auth (vérifiée en live le 29/12/2026) : header **Authorization: Bearer <token>**
// (orthographe anglaise standard). La clé reste côté serveur (MYCAWAN_API_KEY),
// jamais exposée au navigateur.
//
// Base : https://premium.mycawan.com/api · routes /1.0/… · idDomain = 1738,
// idSite = 4606 (L'Oiseau Blanc). Seules les routes « management » (Gestion) sont
// autorisées pour cette clé.
//
// La liste des fiches renvoie DÉJÀ le détail complet (components = ingrédients,
// allergens = allergènes). On la met en cache (10 min) et on mappe à la volée.
// ─────────────────────────────────────────────────────────────────────────────

const BASE_URL = (process.env['MYCAWAN_API_URL'] || 'https://premium.mycawan.com/api').replace(/\/$/, '');
const API_KEY = process.env['MYCAWAN_API_KEY'] || '';
const ID_DOMAIN = process.env['MYCAWAN_ID_DOMAIN'] || '1738';
const ID_SITE = process.env['MYCAWAN_ID_SITE'] || '4606';

const TIMEOUT_MS = 30_000;

export type MycawanErrorCode = 'NOT_CONFIGURED' | 'UNAUTHORIZED' | 'HTTP_ERROR' | 'NETWORK' | 'BAD_JSON';

export class MycawanError extends Error {
  code: MycawanErrorCode;
  status: number;
  details?: unknown;
  constructor(code: MycawanErrorCode, message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'MycawanError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isConfigured(): boolean {
  return API_KEY.length > 0;
}
export function getIdDomain(): string {
  return ID_DOMAIN;
}

async function mycawanFetch(path: string): Promise<unknown> {
  if (!isConfigured()) {
    throw new MycawanError('NOT_CONFIGURED', 'Clé API MyCawan non configurée (MYCAWAN_API_KEY).', 503);
  }
  const url = `${BASE_URL}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${API_KEY}`, Accept: 'application/json' },
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    logger.error({ err, url }, '[mycawan] échec réseau');
    throw new MycawanError('NETWORK', 'MyCawan injoignable (réseau / timeout).', 502);
  }
  clearTimeout(timer);

  const raw = await res.text();
  if (res.status === 401 || res.status === 403) {
    logger.warn({ url, status: res.status }, '[mycawan] accès refusé');
    throw new MycawanError('UNAUTHORIZED', 'Clé API MyCawan refusée ou droits insuffisants.', 502, raw.slice(0, 300));
  }
  if (!res.ok) {
    throw new MycawanError('HTTP_ERROR', `MyCawan a répondu ${res.status}.`, 502, raw.slice(0, 300));
  }
  if (!raw.trim()) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new MycawanError('BAD_JSON', 'Réponse MyCawan illisible (JSON invalide).', 502, raw.slice(0, 300));
  }
}

// ── Types bruts (sous-ensemble utile) ────────────────────────────────────────
interface RawComponent {
  name?: string;
  order?: number;
  unitName?: string;
  rawQuantity?: number;
  netQuantity?: number;
}
interface RawAllergen {
  id?: number;
  name?: string;
}
interface RawSheet {
  id: number;
  name?: string;
  family?: string | null;
  major?: string | null;
  disabled?: boolean;
  priceIncludingTax?: number | null;
  components?: RawComponent[];
  allergens?: RawAllergen[];
  steps?: unknown[];
}

// ── Cache de la liste (1 Mo, ~1100 fiches) ───────────────────────────────────
let cache: { at: number; data: RawSheet[] } | null = null;
const CACHE_TTL_MS = 10 * 60 * 1000;

async function getSheets(force = false): Promise<RawSheet[]> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.data;
  const data = await mycawanFetch(`/1.0/management/technicalsheets/${ID_DOMAIN}`);
  const arr = Array.isArray(data) ? (data as RawSheet[]) : [];
  cache = { at: Date.now(), data: arr };
  return arr;
}

// ── DTO mappés (pour l'admin / l'étiquette) ──────────────────────────────────
export interface FicheSummary {
  id: number;
  name: string;
  family: string | null;
  allergens: string[];
  disabled: boolean;
}
export interface FicheLabel {
  id: number;
  name: string;
  family: string | null;
  ingredients: string[];
  allergens: string[];
}

function mapAllergens(s: RawSheet): string[] {
  return (s.allergens ?? []).map((a) => (a.name ?? '').trim()).filter(Boolean);
}
function mapIngredients(s: RawSheet): string[] {
  return (s.components ?? [])
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((c) => (c.name ?? '').trim())
    .filter(Boolean);
}

/** Liste légère pour le sélecteur admin (triée par nom, fiches désactivées exclues). */
export async function listFiches(): Promise<FicheSummary[]> {
  const sheets = await getSheets();
  return sheets
    .filter((s) => !s.disabled)
    .map((s) => ({
      id: s.id,
      name: (s.name ?? '').trim() || `Fiche ${s.id}`,
      family: s.family ?? s.major ?? null,
      allergens: mapAllergens(s),
      disabled: !!s.disabled,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

/** Détail d'une fiche pour composer l'étiquette (nom + ingrédients + allergènes). */
export async function getFiche(id: number): Promise<FicheLabel | null> {
  const sheets = await getSheets();
  const s = sheets.find((x) => x.id === id);
  if (!s) return null;
  return {
    id: s.id,
    name: (s.name ?? '').trim() || `Fiche ${s.id}`,
    family: s.family ?? s.major ?? null,
    ingredients: mapIngredients(s),
    allergens: mapAllergens(s),
  };
}

// ── État de la configuration (écran admin) ───────────────────────────────────
export interface MycawanStatus {
  configured: boolean;
  baseUrl: string;
  idDomain: string;
  idSite: string | null;
  reachable?: boolean;
  authorized?: boolean;
  fichesCount?: number;
  message: string;
}

export async function getStatus(): Promise<MycawanStatus> {
  const base: MycawanStatus = {
    configured: isConfigured(),
    baseUrl: BASE_URL,
    idDomain: ID_DOMAIN,
    idSite: ID_SITE || null,
    message: '',
  };
  if (!base.configured) {
    base.message = 'Clé API MyCawan non configurée. Renseigne MYCAWAN_API_KEY côté serveur.';
    return base;
  }
  try {
    const sheets = await getSheets();
    base.reachable = true;
    base.authorized = true;
    base.fichesCount = sheets.length;
    base.message = `Clé API valide — ${sheets.length} fiches techniques accessibles.`;
  } catch (err) {
    if (err instanceof MycawanError) {
      base.reachable = err.code !== 'NETWORK';
      base.authorized = err.code === 'UNAUTHORIZED' ? false : undefined;
      base.message =
        err.code === 'UNAUTHORIZED'
          ? 'Clé API présente mais refusée par MyCawan (droits insuffisants).'
          : `Clé présente mais appel échoué : ${err.message}`;
    } else {
      base.reachable = false;
      base.message = 'Erreur inattendue lors du test MyCawan.';
    }
  }
  return base;
}
