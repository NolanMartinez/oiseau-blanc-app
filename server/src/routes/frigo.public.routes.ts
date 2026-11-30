import { Router } from 'express';
import {
  listFridges,
  getFridge,
  syncFridgeStock,
  syncFridgeMenu,
  syncFridgeLockers,
  recordSale,
  recordFridgeStatus,
  flushFridgeNotifications,
  pullFridgeCommands,
} from '../controllers/frigo.controller';
import { loyaltyLookup, loyaltyRedeem } from '../controllers/loyalty.controller';
import { sendReceipt } from '../controllers/receipt.controller';

const router = Router();

router.get('/frigos', listFridges);
router.get('/frigos/:id', getFridge);
// La borne pousse son inventaire réel (stock par plat) ici.
router.post('/frigos/:id/stock', syncFridgeStock);
// La borne pousse sa carte complète (plats + prix + DLC + stock + images).
router.post('/frigos/:id/menu', syncFridgeMenu);
// La borne pousse la carte des casiers remplis (casier → plat) pour l'ouverture à distance.
router.post('/frigos/:id/lockers', syncFridgeLockers);
// La borne remonte une vente.
router.post('/frigos/:id/sales', recordSale);
// La borne remonte l'état de son TPE (visible à distance dans l'admin).
router.post('/frigos/:id/status', recordFridgeStatus);
// La borne demande l'envoi immédiat des notifs « nouveaux plats » (fin de réassort).
router.post('/frigos/:id/flush-notifications', flushFridgeNotifications);
// La borne récupère ses commandes d'ouverture/fermeture à distance.
router.get('/frigos/:id/commands', pullFridgeCommands);
// Fidélité : consultation du solde (avant paiement) et échange d'un repas offert.
router.post('/frigos/:id/loyalty/lookup', loyaltyLookup);
router.post('/frigos/:id/loyalty/redeem', loyaltyRedeem);
// Justificatif d'achat (reçu) envoyé par email.
router.post('/frigos/:id/receipt', sendReceipt);

export default router;
