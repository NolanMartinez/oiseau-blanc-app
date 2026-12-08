// Carte des casiers remontée par la borne (board + n° de casier → plat).
//
// Gardée EN MÉMOIRE (comme fridgeStatus) : c'est un état temps réel et éphémère
// que la borne pousse régulièrement. Pas de table en base → aucune migration.
// Si la borne cesse de pousser (hors ligne), la carte expire pour ne pas afficher
// une liste de casiers obsolète.

export interface LockerEntry {
  board: string;
  boxNumber: number;
  dishId: string;
  state: string; // idle | open | error
}

interface LockersSnapshot {
  lockers: LockerEntry[];
  at: number;
}

const store = new Map<string, LockersSnapshot>();

// Au-delà de ce délai sans remontée, la carte est considérée périmée.
const STALE_MS = 15 * 60 * 1000;

export function setLockers(frigoId: string, lockers: LockerEntry[]): void {
  store.set(frigoId, { lockers, at: Date.now() });
}

export function getLockers(frigoId: string): LockerEntry[] {
  const snap = store.get(frigoId);
  if (!snap) return [];
  if (Date.now() - snap.at > STALE_MS) return [];
  return snap.lockers;
}

/**
 * Retire un casier de la carte en mémoire (son contenu a été vidé depuis l'admin).
 * Le casier physique existe toujours : on enlève juste l'entrée « rempli » pour
 * qu'il disparaisse de la liste. La prochaine remontée de la borne fait foi.
 * Retourne true si un casier a bien été retiré.
 */
export function removeLocker(frigoId: string, board: string, boxNumber: number): boolean {
  const snap = store.get(frigoId);
  if (!snap) return false;
  const before = snap.lockers.length;
  const lockers = snap.lockers.filter((l) => !(l.board === board && l.boxNumber === boxNumber));
  if (lockers.length === before) return false;
  store.set(frigoId, { lockers, at: snap.at });
  return true;
}
