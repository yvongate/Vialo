/** Le découpage d'un long tournage (E05-REQ-01, 02 et 11) : des morceaux de 40 secondes, coupés
 * sur des images clés pour ne rien réencoder ni perdre. Règle tirée du code du worker, pas encore
 * vérifiée sur de vraies vidéos. */

export const SEGMENT_MS = 40_000;
/** Une fin plus courte reste avec le morceau précédent ; un sens plus court se refilme. */
export const MIN_WALK_MS = 20_000;
/** Ce que le serveur accepte au plus. */
export const MAX_SEGMENT_MS = 60_000;

/** Un tournage d'un sens : la marche est entre les deux tours sur soi. */
export interface Walk {
  durationMs: number;
  walkStartMs: number;
  walkEndMs: number;
}

export const isTooShort = ({ walkStartMs, walkEndMs }: Walk) => walkEndMs - walkStartMs < MIN_WALK_MS;

/** Faux quand la vidéo part telle quelle : inutile de lire ses images clés. */
export const mayNeedCuts = ({ durationMs, walkEndMs }: Walk) =>
  durationMs > MAX_SEGMENT_MS || walkEndMs >= SEGMENT_MS + MIN_WALK_MS;

/** Les instants où couper, parmi les images clés (croissantes). Chaque morceau garde de la marche :
 * aucun ne contient qu'un tour sur soi. */
export function planCuts({ durationMs, walkStartMs, walkEndMs }: Walk, keyframesMs: number[]): number[] {
  const cuts: number[] = [];
  let start = 0;
  for (;;) {
    let cut = keyframesMs.find((time) => time >= start + SEGMENT_MS && time < durationMs);
    if (cut === undefined || walkEndMs - cut < MIN_WALK_MS) {
      // La fin reste avec le morceau en cours, s'il tient dans la limite du serveur.
      if (durationMs - start <= MAX_SEGMENT_MS) return cuts;
      // Sinon (un tour à l'arrivée en plus), la marche qui reste est partagée en deux.
      const middle = (Math.max(start, walkStartMs) + walkEndMs) / 2;
      const inside = keyframesMs.filter((time) => time > start && time < durationMs);
      if (inside.length === 0) return cuts;
      cut = inside.reduce((best, time) => (Math.abs(time - middle) < Math.abs(best - middle) ? time : best));
    }
    cuts.push(cut);
    start = cut;
  }
}
