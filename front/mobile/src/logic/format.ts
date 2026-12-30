/** Durées, tailles et comptes affichés à l'écran. */
import type { HeldMission, Recording } from "./types.ts";

/** `58000` donne `0:58`. */
export function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export const megabytes = (bytes: number) => Math.max(1, Math.round(bytes / 1_000_000));

/** Un sens à un mètre par seconde. */
export const walkMinutes = (lengthM: number) => Math.max(1, Math.round(lengthM / 60));

export const outward = (mission: HeldMission): Recording | undefined =>
  mission.recordings.find((recording) => recording.direction === "out" && recording.position === 0);

/** La durée filmée, tous morceaux réunis. */
export const videoDuration = (mission: HeldMission) =>
  mission.recordings.reduce((total, recording) => total + recording.durationMs, 0);

/** Ce que pèsent les vidéos d'une mission. */
export const videoBytes = (mission: HeldMission) =>
  mission.recordings.reduce((total, recording) => total + recording.sizeBytes, 0);

/** La pastille de « Mes missions » : les rues à filmer ou à finir. */
export const toFilm = (held: HeldMission[]) => held.filter((mission) => !outward(mission)).length;
