import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import { getRecommendations } from '../services/recommendation.service';
import { runAiAnalysis, getLastAnalysis, rescheduleDailyAiAnalysis } from '../services/aiAnalysis.service';
import { getAiConfig, setAiConfig } from '../services/settings.service';

const router = Router();
router.use(requireAuth);

router.get('/', async (_req, res) => {
  const data = await getRecommendations();
  res.json(data);
});

// Analyse IA (OpenAI) — LECTURE SEULE : propose promos + ajustements de stock,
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

// Réglage de l'heure de l'analyse automatique du matin.
router.get('/ai/config', async (_req, res) => {
  res.json(await getAiConfig());
});

const aiConfigSchema = z.object({
  hour: z.number().int().min(0).max(23).optional(),
  instructions: z.string().max(2000).optional(),
});
router.put('/ai/config', async (req, res) => {
  const parsed = aiConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Paramètres invalides (heure 0-23, consigne ≤ 2000 caractères).' });
    return;
  }
  // Mise à jour partielle : on fusionne avec la config existante.
  const current = await getAiConfig();
  const config = await setAiConfig({
    hour: parsed.data.hour ?? current.hour,
    instructions: parsed.data.instructions ?? current.instructions,
  });
  rescheduleDailyAiAnalysis(); // prise en compte immédiate de la nouvelle heure
  res.json(config);
});

export default router;
