import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { App as CapApp } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { useUserAuth } from '../../context/UserAuthContext';
import { checkFavoritePromos, checkReviewPrompts, isNative } from '../../services/localNotifs';

// Toutes les 10 min tant que l'app est au premier plan.
const POLL_MS = 10 * 60 * 1000;

/**
 * Surveille les promos du frigo favori et déclenche une notification LOCALE
 * pour les nouvelles. Monté une seule fois à la racine de l'app (natif only).
 * Déclencheurs : lancement, reprise (premier plan) et intervalle léger.
 */
export function PromoNotifier() {
  const { subscriber } = useUserAuth();
  const favoriId = subscriber?.favoriId ?? null;
  const navigate = useNavigate();

  useEffect(() => {
    if (!isNative()) return;

    // Vérif immédiate au montage / changement de frigo favori.
    void checkFavoritePromos(favoriId);
    void checkReviewPrompts();

    // Reprise de l'app (retour au premier plan).
    const resumeP = CapApp.addListener('resume', () => {
      void checkFavoritePromos(favoriId);
      void checkReviewPrompts();
    });

    // Tap sur la notification → ouvre le frigo favori.
    const tapP = LocalNotifications.addListener('localNotificationActionPerformed', (e) => {
      const url = (e.notification.extra as { url?: string } | undefined)?.url;
      if (url) navigate(url);
    });

    // Sondage léger tant que l'app vit (premier plan).
    const timer = window.setInterval(() => {
      void checkFavoritePromos(favoriId);
      void checkReviewPrompts();
    }, POLL_MS);

    return () => {
      void resumeP.then((h) => h.remove());
      void tapP.then((h) => h.remove());
      window.clearInterval(timer);
    };
  }, [favoriId, navigate]);

  return null;
}
