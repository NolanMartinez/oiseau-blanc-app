import type { Request, Response } from 'express';
import { MycawanError, getStatus, listFiches, getFiche } from '../services/mycawan.service';

// Endpoints admin MyCawan (étiquettes barquettes). Protégés par requireAuth.
// La clé reste côté serveur ; on n'expose que des données produit mappées.

function handleError(res: Response, err: unknown): void {
  if (err instanceof MycawanError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  res.status(500).json({ error: 'Erreur interne MyCawan.' });
}

// GET /api/v1/admin/mycawan/status
export async function status(_req: Request, res: Response): Promise<void> {
  res.json(await getStatus());
}

// GET /api/v1/admin/mycawan/fiches — liste légère (id, nom, famille, allergènes).
export async function fiches(_req: Request, res: Response): Promise<void> {
  try {
    res.json({ fiches: await listFiches() });
  } catch (err) {
    handleError(res, err);
  }
}

// GET /api/v1/admin/mycawan/fiches/:id — détail pour l'étiquette.
export async function fiche(req: Request, res: Response): Promise<void> {
  const id = Number(req.params['id']);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Identifiant de fiche invalide.' });
    return;
  }
  try {
    const f = await getFiche(id);
    if (!f) {
      res.status(404).json({ error: 'Fiche technique introuvable.' });
      return;
    }
    res.json({ fiche: f });
  } catch (err) {
    handleError(res, err);
  }
}
