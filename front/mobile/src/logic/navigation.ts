/** Trois onglets, et au plus un écran par-dessus. Aucune bibliothèque de navigation. */
import type { Direction } from "./types.ts";

export type Tab = "map" | "missions" | "account";

export type SignMode = "signup" | "signin";

/** La liste des réglages, puis ce qu'elle ouvre sans quitter les réglages. */
export type SettingsPage = "list" | "notifications" | "language" | "appearance" | "gestures" | "about";

export type Over =
  | { name: "intro" }
  /** La proposition des notifications, après la première rue filmée. */
  | { name: "offer" }
  | { name: "settings"; page: SettingsPage }
  | { name: "address" }
  /** Créer un compte ou se connecter ; avec une rue, la réserver ensuite. */
  | { name: "sign"; mode: SignMode; missionId: string | null }
  | { name: "deletion" }
  | { name: "camera"; missionId: string; direction: Direction }
  | { name: "tracking"; missionId: string };

export interface Route {
  tab: Tab;
  over: Over | null;
  /** L'écran à retrouver en fermant celui du dessus : la liste des réglages. */
  under?: Over;
}

export const START: Route = { tab: "map", over: null };

export const showTab = (tab: Tab): Route => ({ tab, over: null });

export const openOver = (route: Route, over: Over): Route => ({ tab: route.tab, over });

/** Ouvre depuis un écran du dessus, qui reviendra à la fermeture. */
export const openAbove = (route: Route, over: Over): Route =>
  route.over ? { tab: route.tab, over, under: route.over } : openOver(route, over);

export const closeOver = (route: Route): Route => ({ tab: route.tab, over: route.under ?? null });

/** Au premier lancement, la présentation puis l'adresse du serveur (E08-REQ-02) ; ensuite, la
 * carte. */
export const startRoute = (server: string | null, hasSeenIntro: boolean): Route => {
  if (!hasSeenIntro) return openOver(START, { name: "intro" });
  return server ? START : openOver(START, { name: "address" });
};

/** Le retour d'Android ; `null` : quitter l'application. */
export function back(route: Route, server: string | null): Route | null {
  // Sans adresse, il n'y a rien derrière la présentation ni derrière l'écran de l'adresse.
  if (route.over) {
    const isFirst = !server && (route.over.name === "intro" || route.over.name === "address");
    return isFirst ? null : closeOver(route);
  }
  return route.tab === "map" ? null : START;
}
