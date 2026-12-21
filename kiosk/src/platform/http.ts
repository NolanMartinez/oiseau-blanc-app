// fetch unifié : dans Tauri on passe par le plugin HTTP (contourne CORS et
// permet d'atteindre un backend LAN) ; sinon fetch navigateur standard.
import { isTauri } from "./env";

// Clé borne (header x-kiosk-key) envoyée sur CHAQUE requête quand elle est
// configurée. Le serveur ne l'exige que sur les endpoints d'écriture
// (stock/menu/casiers/statut/vente) ; l'envoyer partout est sans effet sur les
// lectures et garantit qu'aucun appel d'écriture ne l'oublie.
let kioskApiKey = "";

/** Définit (ou efface) la clé borne appliquée à toutes les requêtes. */
export function setKioskApiKey(key: string | undefined | null): void {
  kioskApiKey = (key ?? "").trim();
}

export async function kioskFetch(input: string, init?: RequestInit): Promise<Response> {
  const finalInit: RequestInit = kioskApiKey
    ? {
        ...init,
        headers: {
          ...((init?.headers as Record<string, string> | undefined) ?? {}),
          "x-kiosk-key": kioskApiKey,
        },
      }
    : (init ?? {});

  if (isTauri()) {
    const { fetch } = await import("@tauri-apps/plugin-http");
    return fetch(input, finalInit);
  }
  return window.fetch(input, finalInit);
}
