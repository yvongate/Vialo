/** La distance parcourue d'après le GPS (AD-11), calculée ici, sans Android. */

export interface Fix {
  latitude: number;
  longitude: number;
  /** Rayon d'incertitude en mètres ; `null` si le téléphone ne le donne pas. */
  accuracyM: number | null;
  timeMs: number;
}

/** Au-delà, la position est trop floue pour compter des mètres. */
export const MAX_ACCURACY_M = 20;
/** Immobile, le GPS tremble : seul un déplacement de cette taille compte. */
const MIN_STEP_M = 5;
/** Plus vite, ce n'est pas un piéton mais un saut du GPS. */
const MAX_SPEED_M_PER_S = 5;
const METRES_PER_DEGREE = 111_195;

export const isPrecise = (fix: Fix): fix is Fix & { accuracyM: number } =>
  fix.accuracyM !== null && fix.accuracyM <= MAX_ACCURACY_M;

/** Sur quelques centaines de mètres, la Terre est plate. */
function metresBetween(a: Fix, b: Fix): number {
  const flat = Math.cos((a.latitude * Math.PI) / 180);
  return METRES_PER_DEGREE * Math.hypot(b.latitude - a.latitude, (b.longitude - a.longitude) * flat);
}

/** Compte les mètres d'une marche ; `start` est la position au départ, si elle est connue. La
 * fonction rendue prend chaque position et donne le total, ou `null` pour une position floue. */
export function createWalk(start: Fix | null = null): (fix: Fix) => number | null {
  let metres = 0;
  /** La dernière position comptée, et la dernière crédible. */
  let counted = start;
  let last = start;
  return (fix) => {
    if (!isPrecise(fix)) return null;
    if (!counted || !last) {
      counted = last = fix;
      return metres;
    }
    const seconds = (fix.timeMs - last.timeMs) / 1000;
    if (metresBetween(last, fix) > MAX_SPEED_M_PER_S * seconds + fix.accuracyM) return metres;
    last = fix;
    const step = metresBetween(counted, fix);
    if (step >= Math.max(MIN_STEP_M, fix.accuracyM / 2)) {
      metres += step;
      counted = fix;
    }
    return metres;
  };
}
