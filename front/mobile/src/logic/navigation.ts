/** Trois onglets, et au plus un écran par-dessus. Aucune bibliothèque de navigation. */

export type Tab = "map" | "missions" | "account";

export type Over =
  | { name: "address" }
  | { name: "camera"; missionId: string }
  | { name: "tracking"; missionId: string };

export interface Route {
  tab: Tab;
  over: Over | null;
}

export const START: Route = { tab: "map", over: null };

export const showTab = (tab: Tab): Route => ({ tab, over: null });

export const openOver = (route: Route, over: Over): Route => ({ ...route, over });

/** Au premier lancement, la personne saisit d'abord l'adresse du serveur. */
export const startRoute = (server: string | null): Route =>
  server ? START : openOver(START, { name: "address" });

/** Le retour d'Android ; `null` : quitter l'application. */
export function back(route: Route, server: string | null): Route | null {
  // Sans adresse, il n'y a rien derrière l'écran de l'adresse.
  if (route.over) return route.over.name === "address" && !server ? null : { ...route, over: null };
  return route.tab === "map" ? null : START;
}
