/** Ce que le téléphone garde. Noms et états de docs/contract.yaml. */

export type Direction = "out" | "back";

/** Points [longitude, latitude], de A à B. */
export type Line = [number, number][];

export interface Recording {
  direction: Direction;
  /** Rang du morceau dans sa direction. */
  position: number;
  /** Noms des fichiers dans le dossier de la mission. */
  file: string;
  gyroFile: string | null;
  durationMs: number;
  sizeBytes: number;
  recordedAt: string;
  /** Position et cap au tournage, quand le téléphone les donne (envoi, E02-REQ-15). */
  latitude?: number;
  longitude?: number;
  headingDeg?: number;
}

/** Une mission réservée par ce téléphone, gardée avec ce qu'il faut pour filmer sans serveur. */
export interface HeldMission {
  missionId: string;
  reservationId: string;
  /** Secret : reste dans l'application, la page ne le reçoit jamais. */
  token: string;
  name: string;
  lengthM: number;
  line: Line;
  recordings: Recording[];
}

export interface State {
  version: 1;
  /** `http://hôte:port`, ou `null` tant que la personne ne l'a pas saisie. */
  server: string | null;
  held: HeldMission[];
}
