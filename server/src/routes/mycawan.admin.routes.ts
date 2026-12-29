import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import {
  status,
  domains,
  technicalSheets,
  technicalSheet,
  products,
  product,
} from '../controllers/mycawan.controller';

// Ossature MyCawan (étiquettes barquettes). Toutes les routes sont admin only :
// la clé API reste côté serveur, jamais exposée au navigateur.
const router = Router();
router.use(requireAuth);

// État de la configuration + test de la clé (si présente).
router.get('/status', status);
// Référentiels (donne les idDomain/idSite réels).
router.get('/domains', domains);
// Fiches techniques du module Gestion (recettes → ingrédients + allergènes).
router.get('/technicalsheets', technicalSheets);
router.get('/technicalsheets/:id', technicalSheet);
// Produits (fallback allergènes matières premières si besoin).
router.get('/products', products);
router.get('/products/:id', product);

export default router;
