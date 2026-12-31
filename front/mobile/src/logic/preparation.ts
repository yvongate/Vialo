/** Avant d'ouvrir la caméra (E08-REQ-03 à 06) : les gestes et les accès à la première fois, puis la
 * place et la batterie à chaque fois. */
import { TURN_MAX_MS } from "./filming.ts";
import type { Direction, HeldMission, Seen } from "./types.ts";

/** Ce que le module de tournage lit dans le téléphone. */
export interface Resources {
  freeBytes: number;
  /** `null` : le téléphone ne le dit pas. */
  batteryPercent: number | null;
  isCharging: boolean;
}

/** Un sens, marché à un mètre par seconde : 760 Mo pour 180 m aller et retour. À mesurer sur le
 * téléphone. */
export const TAKE_BYTES_PER_METRE = 380_000_000 / 180;
/** Les deux tours sur soi d'un sens, comptés en mètres de marche. */
const TURNS_METRES = (2 * TURN_MAX_MS) / 1000;
/** Faible à partir de là, si le téléphone n'est pas branché. */
export const LOW_BATTERY_PERCENT = 15;

/** Les sens dont la vidéo reste à écrire : celui qu'on filme, et ceux qui manquent. */
export const takesLeft = ({ recordings }: HeldMission, direction: Direction): number =>
  (["out", "back"] as const).filter(
    (side) => side === direction || !recordings.some((recording) => recording.direction === side),
  ).length;

/** La place à avoir libre pour ces vidéos, plus une : la découpe en écrit la copie avant d'effacer
 * la vidéo entière. */
export const neededBytes = (mission: HeldMission, direction: Direction): number =>
  Math.round((mission.lengthM + TURNS_METRES) * TAKE_BYTES_PER_METRE * (takesLeft(mission, direction) + 1));

export type Step = "gestures" | "access" | "checking" | "space" | "battery" | "camera";

export interface Preparation {
  seen: Seen;
  mission: HeldMission;
  direction: Direction;
  /** `undefined` : pas encore lu ; `null` : illisible, on ne bloque pas. */
  resources: Resources | null | undefined;
  /** La personne a choisi de filmer malgré la batterie. */
  isBatteryAccepted: boolean;
}

/** Ce qu'il faut montrer avant la caméra ; `camera` : l'ouvrir. */
export function beforeFilming({ seen, mission, direction, resources, isBatteryAccepted }: Preparation): Step {
  if (!seen.gestures) return "gestures";
  if (!seen.access) return "access";
  if (resources === undefined) return "checking";
  if (resources === null) return "camera";
  if (resources.freeBytes < neededBytes(mission, direction)) return "space";
  const { batteryPercent, isCharging } = resources;
  const isLow = batteryPercent !== null && batteryPercent <= LOW_BATTERY_PERCENT && !isCharging;
  return isLow && !isBatteryAccepted ? "battery" : "camera";
}

/** Les mégaoctets affichés : la place libre arrondie en bas, la place demandée en haut, pour que
 * le manque s'additionne. */
export function spaceFigures(freeBytes: number, needed: number) {
  const free = Math.floor(freeBytes / 1_000_000);
  const required = Math.ceil(needed / 1_000_000);
  return { free, required, missing: required - free };
}
