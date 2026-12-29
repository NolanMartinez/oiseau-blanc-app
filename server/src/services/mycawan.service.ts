import { logger } from '../utils/logger';

// ─────────────────────────────────────────────────────────────────────────────
// Client API MyCawan (ex-Netresto) — ossature pour la fonctionnalité d'impression
// d'étiquettes de barquettes (ingrédients + allergènes depuis les fiches techniques
// du module Gestion). Confirmé par le support MyCawan (16 déc. 2026) : les fiches
// techniques Gestion SONT exposées par l'API (les fiches/productions HACCP ne le
// sont pas).
//
// ⚠️ Rien ne fonctionne tant que la clé API (émise par Netresto, via Frédéric) n'est
// pas renseignée dans MYCAWAN_API_KEY. Toute la couche est codée pour échouer
// proprement (NOT_CONFIGURED) en attendant, sans jamais exposer la clé au navigateur.
//
// Particularités de l'API :
//  • Base : https://premium.mycawan.com/api
//  • Auth : header « Autorisation » (orthographe FRANÇAISE, pas « Authorization »).
//  • Routes versionnées : préfixe /1.0/ (quelques-unes en /2.0/).
//  • La plupart des routes exigent {idDomain} (+ parfois {idSite}), obtenus via
//    GET /1.0/ref/domains. Pour L'Oiseau Blanc : idDomain = « LEMEMM ».
// ─────────────────────────────────────────────────────────────────────────────

const BASE_URL = (process.env['MYCAWAN_API_URL'] || 'https://premium.mycawan.com/api').replace(/\/$/, '');
const API_KEY = process.env['MYCAWAN_API_KEY'] || '';
// idDomain par défaut (domaine L'Oiseau Blanc). Surchageable par env le jour où
// on gère plusieurs domaines.
const ID_DOMAIN = process.env['MYCAWAN_ID_DOMAIN'] || 'LEMEMM';
const ID_SITE = process.env['MYCAWAN_ID_SITE'] || '';

// Timeout réseau (certaines exports de fiches techniques peuvent être volumineux).
const TIMEOUT_MS = 20_000;

export type MycawanErrorCode = 'NOT_CONFIGURED' | 'UNAUTHORIZED' | 'HTTP_ERROR' | 'NETWORK' | 'BAD_JSON';

// Erreur typée pour que le contrôleur traduise en bon code HTTP + message FR.
export class MycawanError extends Error {
  code: MycawanErrorCode;
  status: number; // code HTTP à renvoyer côté admin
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

// Appel générique. `path` commence par « / » (ex: /1.0/ref/domains). Retourne le
// JSON brut (type `unknown` — on mappera les champs une fois un vrai exemple obtenu).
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
      headers: {
        // ⚠️ orthographe française voulue par l'API MyCawan.
        Autorisation: API_KEY,
        Accept: 'application/json',
      },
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
    throw new MycawanError('UNAUTHORIZED', 'Clé API MyCawan refusée ou droits insuffisants.', 502, raw.slice(0, 500));
  }
  if (!res.ok) {
    logger.warn({ url, status: res.status }, '[mycawan] erreur HTTP');
    throw new MycawanError('HTTP_ERROR', `MyCawan a répondu ${res.status}.`, 502, raw.slice(0, 500));
  }

  if (!raw.trim()) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new MycawanError('BAD_JSON', 'Réponse MyCawan illisible (JSON invalide).', 502, raw.slice(0, 500));
  }
}

// ── Référentiels ────────────────────────────────────────────────────────────
// Liste des domaines accessibles avec la clé (donne les idDomain / idSite réels).
export function listDomains(): Promise<unknown> {
  return mycawanFetch('/1.0/ref/domains');
}

// ── Fiches techniques (module Gestion) — cœur de la fonctionnalité étiquettes ──
// Liste des fiches techniques (recettes) du domaine.
export function listTechnicalSheets(idDomain: string = ID_DOMAIN): Promise<unknown> {
  return mycawanFetch(`/1.0/management/technicalsheets/${encodeURIComponent(idDomain)}`);
}

// Détail d'une fiche technique (doit contenir ingrédients + allergènes → étiquette).
export function getTechnicalSheet(idTechnicalSheet: string, idDomain: string = ID_DOMAIN): Promise<unknown> {
  return mycawanFetch(
    `/1.0/management/technicalsheet/${encodeURIComponent(idDomain)}/${encodeURIComponent(idTechnicalSheet)}`,
  );
}

// ── Produits (fallback allergènes si besoin) ──────────────────────────────────
export function listProducts(idDomain: string = ID_DOMAIN): Promise<unknown> {
  return mycawanFetch(`/1.0/management/products/${encodeURIComponent(idDomain)}`);
}

export function getProduct(idProduct: string, idDomain: string = ID_DOMAIN): Promise<unknown> {
  return mycawanFetch(
    `/1.0/management/product/${encodeURIComponent(idDomain)}/${encodeURIComponent(idProduct)}`,
  );
}

// ── État de la configuration (pour l'écran admin « Étiquettes ») ──────────────
export interface MycawanStatus {
  configured: boolean;
  baseUrl: string;
  idDomain: string;
  idSite: string | null;
  // Résultat d'un ping live /1.0/ref/domains (uniquement si clé configurée).
  reachable?: boolean;
  authorized?: boolean;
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

  // Clé présente → on teste un appel léger pour savoir si elle est acceptée.
  try {
    await listDomains();
    base.reachable = true;
    base.authorized = true;
    base.message = 'Clé API MyCawan valide et acceptée.';
  } catch (err) {
    if (err instanceof MycawanError) {
      base.reachable = err.code !== 'NETWORK';
      base.authorized = err.code !== 'UNAUTHORIZED' ? undefined : false;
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
