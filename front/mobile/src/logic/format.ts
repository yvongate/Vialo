/** Durées, tailles et comptes affichés à l'écran. */
import type { Direction, HeldMission } from "./types.ts";

/** `58000` donne `0:58`. */
export function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export const megabytes = (bytes: number) => Math.max(1, Math.round(bytes / 1_000_000));

/** Un sens à un mètre par seconde. */
export const walkMinutes = (lengthM: number) => Math.max(1, Math.round(lengthM / 60));

/** Le sens qui reste à finir : celui d'une prise à découper, sinon l'aller puis le retour. `null` :
 * la rue est filmée des deux côtés, et ses vidéos peuvent partir. */
export const nextTake = ({ recordings, uncut }: HeldMission): Direction | null =>
  uncut?.direction ??
  (["out", "back"] as const).find((direction) => !recordings.some((r) => r.direction === direction)) ??
  null;

/** La durée filmée, tous morceaux réunis, prise à découper comprise. */
export const videoDuration = (mission: HeldMission) =>
  mission.recordings.reduce((total, recording) => total + recording.durationMs, mission.uncut?.walk.durationMs ?? 0);

/** Ce que pèsent les vidéos d'une mission. */
export const videoBytes = (mission: HeldMission) =>
  mission.recordings.reduce((total, recording) => total + recording.sizeBytes, 0);

/** La pastille de « Mes missions » : les rues à filmer ou à finir. */
export const toFilm = (held: HeldMission[]) => held.filter((mission) => nextTake(mission)).length;
