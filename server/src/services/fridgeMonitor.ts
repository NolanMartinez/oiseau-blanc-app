import { prisma } from '../utils/prisma';
import { logger } from '../utils/logger';
import { sendFridgeOfflineEmail } from './email.service';

// Surveillance « frigo / borne hors ligne ».
//
// Source de vérité : colonne `last_seen_at` (persistée par fridgeStatus.ts à
// chaque synchro de la borne). Un frigo est « en ligne » s'il s'est manifesté
// il y a moins de ONLINE_MS. On s'appuie sur la base (et non la mémoire) pour
// que la détection survive aux redémarrages du serveur.
//
// Deux usages :
//  1. getOfflineFridges() → bannière temps réel sur le dashboard admin.
//  2. scheduleOfflineCheck() → email automatique aux super admins UNIQUEMENT
//     sur une transition en ligne → hors ligne (ou retour) observée pendant la
//     vie du process. On n'alerte jamais au tout premier passage : le 1er tick
//     ne fait qu'établir la ligne de base → aucun faux positif au démarrage,
//     aucun spam.

const ONLINE_MS = 10 * 60 * 1000; // aligné avec services/fridgeStatus.ts
const CHECK_INTERVAL_MS = 5 * 60 * 1000;

export interface OfflineFridge {
  id: string;
  name: string;
  location: string | null;
  lastSeenAt: string; // ISO
  minutesOffline: number;
}

interface SeenFridge {
  id: string;
  name: string;
  location: string | null;
  lastSeenAt: Date | null;
}

async function seenFridges(): Promise<SeenFridge[]> {
  return prisma.fridge.findMany({
    where: { lastSeenAt: { not: null } },
    select: { id: true, name: true, location: true, lastSeenAt: true },
  });
}

/** Frigos déjà vus au moins une fois et actuellement hors ligne. */
export async function getOfflineFridges(): Promise<OfflineFridge[]> {
  const now = Date.now();
  const fridges = await seenFridges();
  return fridges
    .filter((f) => f.lastSeenAt != null && now - f.lastSeenAt.getTime() > ONLINE_MS)
    .map((f) => ({
      id: f.id,
      name: f.name,
      location: f.location,
      lastSeenAt: f.lastSeenAt!.toISOString(),
      minutesOffline: Math.floor((now - f.lastSeenAt!.getTime()) / 60000),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

async function alertRecipients(): Promise<string[]> {
  const env = process.env['OFFLINE_ALERT_TO'] || process.env['DAILY_REPORT_TO'];
  if (env) return env.split(',').map((s) => s.trim()).filter(Boolean);
  const admins = await prisma.admin.findMany({ where: { role: 'SUPER_ADMIN' }, select: { email: true } });
  return admins.map((a) => a.email).filter(Boolean);
}

// État observé au tick précédent (en mémoire). Clé = id frigo.
const wasOnline = new Map<string, boolean>();

export async function runOfflineCheck(): Promise<void> {
  const now = Date.now();
  const fridges = await seenFridges();

  const transitions: { fridge: SeenFridge; nowOnline: boolean }[] = [];
  for (const f of fridges) {
    const online = f.lastSeenAt != null && now - f.lastSeenAt.getTime() < ONLINE_MS;
    const prev = wasOnline.get(f.id);
    wasOnline.set(f.id, online);
    if (prev === undefined) continue; // ligne de base : aucun email au 1er passage
    if (prev && !online) transitions.push({ fridge: f, nowOnline: false });
    else if (!prev && online) transitions.push({ fridge: f, nowOnline: true });
  }
  if (transitions.length === 0) return;

  const recipients = await alertRecipients();
  if (recipients.length === 0) {
    logger.warn('Alerte frigo hors ligne : aucun destinataire (SUPER_ADMIN / OFFLINE_ALERT_TO)');
    return;
  }

  for (const t of transitions) {
    for (const to of recipients) {
      await sendFridgeOfflineEmail(to, {
        name: t.fridge.name,
        location: t.fridge.location,
        lastSeenAt: t.fridge.lastSeenAt ?? new Date(now),
        online: t.nowOnline,
      });
    }
    logger.info({ fridge: t.fridge.name, online: t.nowOnline }, 'Alerte état frigo envoyée');
  }
}

export function scheduleOfflineCheck(): void {
  // 1er passage immédiat → établit la ligne de base (aucun email).
  runOfflineCheck().catch((e) =>
    logger.error({ err: e instanceof Error ? e.message : e }, 'Surveillance frigos : échec du passage initial'),
  );
  setInterval(() => {
    runOfflineCheck().catch((e) =>
      logger.error({ err: e instanceof Error ? e.message : e }, 'Surveillance frigos hors ligne : échec'),
    );
  }, CHECK_INTERVAL_MS);
  logger.info('Surveillance frigos hors ligne planifiée (toutes les 5 min)');
}
