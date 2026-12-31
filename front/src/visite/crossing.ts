/** Au carrefour (E07-REQ-01 et 02) : les rues faites à montrer au bout où l'on est, sans rien
 * afficher. */
import type { End, Neighbor } from "../common/api.ts";

/** Le bout de rue où l'on est : devant soi, ou dans son dos. */
export interface Junction {
  end: End;
  isBehind: boolean;
}

/** Une flèche : la rue voisine, et son côté pour qui regarde devant soi, en degrés (0 tout droit,
 * positif à droite). */
export interface Arrow {
  neighbor: Neighbor;
  turn: number;
}

export type Side = "ahead" | "right" | "left" | "behind";

export function sideOf(turn: number): Side {
  if (Math.abs(turn) <= 45) return "ahead";
  if (Math.abs(turn) >= 135) return "behind";
  return turn > 0 ? "right" : "left";
}

/** Les flèches d'un bout, rangées de gauche à droite ; aucune si aucune rue faite ne le touche. */
export function arrowsAt(neighbors: Neighbor[], junction: Junction | null): Arrow[] {
  if (!junction) return [];
  const { end, isBehind } = junction;
  // Le serveur compte le virage pour qui arrive au bout ; dos au bout, tout est retourné.
  const facing = (turn: number) => (isBehind ? (turn < 0 ? turn + 180 : turn - 180) : turn);
  return neighbors
    .filter((neighbor) => neighbor.end === end)
    .map((neighbor) => ({ neighbor, turn: facing(neighbor.turn_deg) }))
    .sort((a, b) => a.turn - b.turn);
}
