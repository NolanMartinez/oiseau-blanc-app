import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import {
  listFridges,
  getFridge,
  createFridge,
  updateFridge,
  deleteFridge,
  queueFridgeCommand,
  emptyFridgeStock,
  emptyFridgeLocker,
} from '../controllers/frigo.controller';

const router = Router();
router.use(requireAuth);

router.get('/', listFridges);
router.get('/:id', getFridge);
// CRUD frigo (ajout / modification / suppression).
router.post('/', createFridge);
router.patch('/:id', updateFridge);
router.delete('/:id', deleteFridge);
// Ouverture/fermeture à distance d'un casier (empile une commande pour la borne).
router.post('/:id/commands', queueFridgeCommand);
// « Vider » la machine : remet tout son stock à zéro.
router.post('/:id/empty', emptyFridgeStock);
// « Vider » le contenu d'un seul casier (−1 au stock du plat, casier retiré de la liste).
router.post('/:id/lockers/empty', emptyFridgeLocker);

export default router;
