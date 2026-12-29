import { prisma } from '../utils/prisma';
import { logger } from '../utils/logger';

// ─────────────────────────────────────────────────────────────────────────────
// Historisation des relevés de température par frigo — traçabilité chaîne du
// froid (HACCP, obligation légale sur plusieurs mois).
//
// IMPORTANT : on n'enregistre que des relevés RÉELS. La borne ne remonte la
// température qu'en mode matériel « Réel » (jamais en simulateur). En plus, on
// rejette ici toute valeur non finie ou hors d'une plage physiquement plausible,
// pour qu'une erreur de lecture ne pollue jamais le registre légal.
// ─────────────────────────────────────────────────────────────────────────────

// Un relevé au maximum toutes les 10 min par frigo (granularité HACCP largement
// suffisante, ~52 000 lignes/frigo/an). Throttle en mémoire : après un
// redémarrage serveur, au pire un relevé supplémentaire est écrit — sans impact.
const MIN_INTERVAL_MS = 10 * 60 * 1000;
const lastWrite = new Map<string, number>();

// Plage plausible pour un frigo / une chaîne du froid (°C). Hors de ça = erreur
// de lecture → on n'enregistre pas.
const MIN_PLAUSIBLE = -40;
const MAX_PLAUSIBLE = 40;

/** Enregistre un relevé réel (throttlé). Fire-and-forget : n'échoue jamais la requête borne. */
export function recordTemperature(frigoId: string, temperature: number): void {
  if (!Number.isFinite(temperature)) return;
  if (temperature < MIN_PLAUSIBLE || temperature > MAX_PLAUSIBLE) {
    logger.warn({ frigoId, temperature }, '[temp] relevé hors bornes plausibles, ignoré');
    return;
  }
  const now = Date.now();
  if (now - (lastWrite.get(frigoId) ?? 0) < MIN_INTERVAL_MS) return;
  lastWrite.set(frigoId, now);

  prisma.temperatureReading
    .create({ data: { frigoId, temperature: Math.round(temperature * 10) / 10 } })
    .catch((e) =>
      logger.error({ err: e instanceof Error ? e.message : e, frigoId }, '[temp] relevé non enregistré'),
    );
}

export interface TemperatureReadingDTO {
  temperature: number;
  recordedAt: Date;
}

/** Relevés d'un frigo sur une période (triés du plus ancien au plus récent). */
export async function listReadings(
  frigoId: string,
  from?: Date,
  to?: Date,
): Promise<TemperatureReadingDTO[]> {
  const rows = await prisma.temperatureReading.findMany({
    where: {
      frigoId,
      ...(from || to ? { recordedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    },
    orderBy: { recordedAt: 'asc' },
    select: { temperature: true, recordedAt: true },
  });
  return rows;
}

/** Stats résumées (pour l'écran admin) : nb, min, max, moyenne, dernier relevé. */
export async function readingStats(
  frigoId: string,
  from?: Date,
  to?: Date,
): Promise<{ count: number; min: number | null; max: number | null; avg: number | null; last: TemperatureReadingDTO | null }> {
  const where = {
    frigoId,
    ...(from || to ? { recordedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
  };
  const [agg, last] = await Promise.all([
    prisma.temperatureReading.aggregate({
      where,
      _count: { _all: true },
      _min: { temperature: true },
      _max: { temperature: true },
      _avg: { temperature: true },
    }),
    prisma.temperatureReading.findFirst({
      where: { frigoId },
      orderBy: { recordedAt: 'desc' },
      select: { temperature: true, recordedAt: true },
    }),
  ]);
  return {
    count: agg._count._all,
    min: agg._min.temperature,
    max: agg._max.temperature,
    avg: agg._avg.temperature != null ? Math.round(agg._avg.temperature * 10) / 10 : null,
    last,
  };
}
