import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { getRecommendations } from '../services/recommendation.service';
import { runAiAnalysis, getLastAnalysis } from '../services/aiAnalysis.service';

const router = Router();
router.use(requireAuth);

router.get('/', async (_req, res) => {
  const data = await getRecommendations();
  res.json(data);
});

// Analyse IA (Claude) — LECTURE SEULE : propose promos + ajustements de stock,
// n'applique RIEN (l'admin applique manuellement). POST car c'est une action
// explicite (déclenchée par un bouton) et qui a un coût d'API.
router.post('/ai', async (_req, res) => {
  const data = await runAiAnalysis();
  res.json(data);
});

// Dernière analyse en cache (ex. celle du matin à 05:00) — GRATUIT, aucun appel IA.
// Renvoie null si aucune analyse n'a encore été faite depuis le démarrage.
router.get('/ai/last', (_req, res) => {
  res.json(getLastAnalysis() ?? { available: false, cached: false });
});

export default router;
