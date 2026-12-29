import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { status, fiches, fiche } from '../controllers/mycawan.controller';

// Ossature MyCawan (étiquettes barquettes). Admin only : la clé reste serveur.
const router = Router();
router.use(requireAuth);

router.get('/status', status);
router.get('/fiches', fiches);
router.get('/fiches/:id', fiche);

export default router;
