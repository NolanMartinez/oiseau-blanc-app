import type { Request, Response } from 'express';
import {
  MycawanError,
  getStatus,
  listDomains,
  listTechnicalSheets,
  getTechnicalSheet,
  listProducts,
  getProduct,
} from '../services/mycawan.service';

// Ossature admin MyCawan : expose le JSON BRUT des endpoints utiles aux étiquettes.
// Tant qu'on n'a pas vu un vrai exemple de fiche technique, on ne mappe rien — on
// renvoie tel quel pour pouvoir inspecter les champs (ingrédients / allergènes).
// Toutes ces routes sont protégées par requireAuth (admin) en amont.

// Exécute un appel service et traduit MycawanError en réponse HTTP propre.
async function run(res: Response, fn: () => Promise<unknown>): Promise<void> {
  try {
    const data = await fn();
    res.json({ data });
  } catch (err) {
    if (err instanceof MycawanError) {
      res.status(err.status).json({ error: err.message, code: err.code, details: err.details ?? null });
      return;
    }
    res.status(500).json({ error: 'Erreur interne MyCawan.' });
  }
}

// GET /api/v1/admin/mycawan/status
export async function status(_req: Request, res: Response): Promise<void> {
  res.json(await getStatus());
}

// GET /api/v1/admin/mycawan/domains
export async function domains(_req: Request, res: Response): Promise<void> {
  await run(res, () => listDomains());
}

// GET /api/v1/admin/mycawan/technicalsheets
export async function technicalSheets(req: Request, res: Response): Promise<void> {
  const idDomain = typeof req.query['idDomain'] === 'string' ? req.query['idDomain'] : undefined;
  await run(res, () => listTechnicalSheets(idDomain));
}

// GET /api/v1/admin/mycawan/technicalsheets/:id
export async function technicalSheet(req: Request, res: Response): Promise<void> {
  const id = req.params['id'] as string;
  const idDomain = typeof req.query['idDomain'] === 'string' ? req.query['idDomain'] : undefined;
  await run(res, () => getTechnicalSheet(id, idDomain));
}

// GET /api/v1/admin/mycawan/products
export async function products(req: Request, res: Response): Promise<void> {
  const idDomain = typeof req.query['idDomain'] === 'string' ? req.query['idDomain'] : undefined;
  await run(res, () => listProducts(idDomain));
}

// GET /api/v1/admin/mycawan/products/:id
export async function product(req: Request, res: Response): Promise<void> {
  const id = req.params['id'] as string;
  const idDomain = typeof req.query['idDomain'] === 'string' ? req.query['idDomain'] : undefined;
  await run(res, () => getProduct(id, idDomain));
}
