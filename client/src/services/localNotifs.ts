// Notifications LOCALES pour les promos du frigo favori.
//
// Contrairement au Web Push (clés VAPID + service worker), qui ne fonctionne PAS
// dans l'app native (WKWebView iOS / WebView Android), les notifications locales
// sont déclenchées par l'app elle-même quand son code s'exécute : au lancement, à
// la reprise (passage au premier plan) et périodiquement tant qu'elle est ouverte.
//
// Limite assumée : l'app doit tourner pour détecter une promo. La livraison
// garantie app fermée nécessiterait le push natif FCM/APNs (lot ultérieur).

import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import api, { userApi } from './api';

const STORE_KEY = 'friggo_notified_promos';
const REVIEW_STORE_KEY = 'friggo_notified_reviews';

export function isNative(): boolean {
  return Capacitor.isNativePlatform();
}

/**
 * Demande (si besoin) la permission d'afficher des notifications locales.
 * À appeler depuis un geste utilisateur (bouton « Activer les notifications »).
 * Retourne true si la permission est accordée.
 */
export async function ensureLocalNotifPermission(): Promise<boolean> {
  if (!isNative()) return false;
  try {
    let perm = await LocalNotifications.checkPermissions();
    if (perm.display === 'prompt' || perm.display === 'prompt-with-rationale') {
      perm = await LocalNotifications.requestPermissions();
    }
    return perm.display === 'granted';
  } catch {
    return false;
  }
}

async function permissionGranted(): Promise<boolean> {
  if (!isNative()) return false;
  try {
    const perm = await LocalNotifications.checkPermissions();
    return perm.display === 'granted';
  } catch {
    return false;
  }
}

function readNotified(): Set<string> {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function writeNotified(set: Set<string>): void {
  try {
    // On ne garde que les 200 dernières signatures (évite une croissance infinie).
    localStorage.setItem(STORE_KEY, JSON.stringify([...set].slice(-200)));
  } catch {
    /* stockage indisponible — best effort */
  }
}

interface PromoDish {
  id: string;
  name: string;
  promoPercent?: number | null;
  stock: number;
  expiryDate?: string | null;
}

/**
 * Récupère les promos du frigo favori et notifie uniquement les NOUVELLES
 * (plat + % de remise jamais signalés). Regroupe tout en une seule notification
 * pour ne pas spammer. Best effort : n'échoue jamais bruyamment.
 */
export async function checkFavoritePromos(favoriId: string | null): Promise<void> {
  if (!isNative() || !favoriId) return;
  if (!(await permissionGranted())) return;

  let dishes: PromoDish[] = [];
  try {
    const res = await api.get(`/public/frigos/${favoriId}`);
    dishes = res.data?.fridge?.dishes ?? [];
  } catch {
    return;
  }

  const today = new Date().toISOString().slice(0, 10);
  const promos = dishes.filter(
    (d) =>
      (d.promoPercent ?? 0) > 0 &&
      d.stock > 0 &&
      (!d.expiryDate || d.expiryDate.slice(0, 10) >= today),
  );
  if (promos.length === 0) return;

  const notified = readNotified();
  // Signature = plat + % : une promo dont le % change est re-signalée.
  const fresh = promos.filter((d) => !notified.has(`${d.id}:${d.promoPercent}`));
  if (fresh.length === 0) return;

  const title =
    fresh.length === 1
      ? 'Promo dans votre Friggo 🥗'
      : `${fresh.length} promos dans votre Friggo 🥗`;
  const shown = fresh.slice(0, 3).map((p) => `${p.name} (-${p.promoPercent}%)`);
  const body =
    fresh.length === 1
      ? `${fresh[0].name} à -${fresh[0].promoPercent}% — profitez-en !`
      : shown.join(' · ') + (fresh.length > 3 ? ` +${fresh.length - 3}` : '');

  try {
    await LocalNotifications.schedule({
      notifications: [
        {
          id: Math.floor(Date.now() % 2_000_000_000),
          title,
          body,
          schedule: { at: new Date(Date.now() + 1000) },
          extra: { url: '/app/mon-frigo' },
        },
      ],
    });
    fresh.forEach((d) => notified.add(`${d.id}:${d.promoPercent}`));
    writeNotified(notified);
  } catch {
    /* planification impossible — best effort */
  }
}

// ── Invitation à noter un plat acheté (non-invasive) ────────────────────────

interface ReviewPrompt {
  purchaseId: string;
  dishId: string;
  dishName: string;
  purchasedAt: string;
}

function readReviewNotified(): Set<string> {
  try {
    const raw = localStorage.getItem(REVIEW_STORE_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function writeReviewNotified(set: Set<string>): void {
  try {
    localStorage.setItem(REVIEW_STORE_KEY, JSON.stringify([...set].slice(-200)));
  } catch {
    /* stockage indisponible — best effort */
  }
}

const REVIEW_DELAY_MS = 3 * 60 * 60 * 1000; // ~3 h après l'achat
const REVIEW_MAX_AGE_MS = 72 * 60 * 60 * 1000; // au-delà, on n'invite plus

/**
 * Planifie une notification LOCALE non-invasive invitant à noter un plat acheté
 * récemment (le serveur n'en renvoie qu'environ 1 sur 5, déjà non noté). La
 * notif est programmée pour ~3 h après l'achat (ou bientôt si ce délai est déjà
 * passé), et ne se répète jamais pour un même achat. Best effort.
 */
export async function checkReviewPrompts(): Promise<void> {
  if (!isNative()) return;
  if (!(await permissionGranted())) return;
  // Requiert un abonné connecté (token utilisateur).
  if (!localStorage.getItem('user_token')) return;

  let prompts: ReviewPrompt[] = [];
  try {
    const res = await userApi.get('/public/user/purchases/review-prompts');
    prompts = res.data?.prompts ?? [];
  } catch {
    return;
  }
  if (prompts.length === 0) return;

  const notified = readReviewNotified();
  const now = Date.now();

  const notifications: {
    id: number;
    title: string;
    body: string;
    schedule: { at: Date };
    extra: { url: string };
  }[] = [];

  for (const p of prompts) {
    if (notified.has(p.purchaseId)) continue;
    const bought = new Date(p.purchasedAt).getTime();
    if (Number.isNaN(bought)) continue;
    // Marque comme traité quoi qu'il arrive (évite toute répétition).
    notified.add(p.purchaseId);
    if (now - bought > REVIEW_MAX_AGE_MS) continue; // trop ancien : on ignore

    const at = new Date(Math.max(bought + REVIEW_DELAY_MS, now + 60 * 1000));
    notifications.push({
      id: Math.floor((now + notifications.length) % 2_000_000_000),
      title: 'Votre avis compte 🍽️',
      body: `Vous avez goûté « ${p.dishName} » ? Donnez-lui une note en quelques secondes.`,
      schedule: { at },
      extra: { url: `/app/avis?dish=${p.dishId}` },
    });
  }

  if (notifications.length > 0) {
    try {
      await LocalNotifications.schedule({ notifications });
    } catch {
      /* planification impossible — best effort */
    }
  }
  writeReviewNotified(notified);
}
