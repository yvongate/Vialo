/** Les tours complets sur soi d'un trajet filmé (E07-REQ-04) : là, la visite laisse regarder tout
 * autour. Les deux premiers seuils restent à vérifier sur de vraies vidéos. */
import { MathUtils } from "three";

const TURN_ANGLE = MathUtils.degToRad(330);
const TURN_SPAN_M = 2;
/** En dessous, la personne marche : le tour n'a pas commencé ou il est fini. */
const TURNING_PER_S = MathUtils.degToRad(8);

export interface Heading {
  time_s: number;
  /** Le long du trajet, en mètres. */
  metres: number;
  /** Direction filmée, et la même lissée ; sans saut de +180° à -180°. */
  yaw: number;
  smoothedYaw: number;
}

/** Le premier et le dernier point de chaque tour, dans l'ordre du trajet. */
export function findTurns(points: Heading[]): [number, number][] {
  const found: [number, number][] = [];
  points.forEach((last, end) => {
    for (let start = end - 1; start >= 0; start--) {
      if (last.metres - points[start].metres >= TURN_SPAN_M) break;
      if (Math.abs(last.yaw - points[start].yaw) < TURN_ANGLE) continue;
      // Les passages qui se recouvrent sont le même tour.
      let first = start;
      while (found.length && found[found.length - 1][1] >= first) {
        first = Math.min(first, found.pop()![0]);
      }
      found.push([first, end]);
      break;
    }
  });
  return found.map((turn) => trim(points, turn));
}

/** Retire les pas de marche pris avec le tour, à ses deux bouts. */
function trim(points: Heading[], [start, end]: [number, number]): [number, number] {
  const isStill = (i: number) =>
    Math.abs(points[i + 1].smoothedYaw - points[i].smoothedYaw) <
    TURNING_PER_S * (points[i + 1].time_s - points[i].time_s);
  while (start < end - 1 && isStill(start)) start++;
  while (end > start + 1 && isStill(end - 1)) end--;
  return [start, end];
}
