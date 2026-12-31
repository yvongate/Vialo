/** Ce que le téléphone garde. Noms et états de docs/contract.yaml. */
import type { Walk } from "./cutting.ts";
import type { Place, StopReason } from "./filming.ts";
import type { Preferences } from "./preferences.ts";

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
  /** Présent dès que la vidéo est remise à l'envoi : elle ne se refilme plus. */
  upload?: Upload;
}

export interface Upload {
  /** Nombre de morceaux de la mission, annoncé au serveur. */
  segmentCount: number;
  /** Adresse tus de l'envoi ; `null` tant qu'il n'est pas créé. */
  url: string | null;
  /** Octets arrivés au dernier arrêt, pour l'écran. */
  sentBytes: number;
  /** Le serveur a la vidéo entière : elle est effacée du téléphone. */
  isReceived?: boolean;
}

/** Une vidéo écrite, pas encore rangée en morceaux : notée pour se reprendre, même après avoir
 * quitté l'écran ou fermé l'application. */
export interface Uncut {
  direction: Direction;
  /** Noms des fichiers dans le dossier de la mission. */
  video: string;
  gyro: string | null;
  /** Le fichier du gyroscope a été écrit. */
  gyroscope: boolean;
  walk: Walk;
  sizeBytes: number;
  reason: StopReason;
  /** Le point A, quand le téléphone le donne. */
  start: Place | null;
  recordedAt: string;
}

/** Une mission réservée par ce téléphone, gardée avec ce qu'il faut pour filmer sans serveur. */
export interface HeldMission {
  missionId: string;
  reservationId: string;
  /** Secret : reste dans l'application, la page ne le reçoit jamais. */
  token: string;
  /** Le compte qui l'a réservée : sa suppression efface la rue de ce téléphone. */
  pseudo?: string;
  name: string;
  lengthM: number;
  line: Line;
  recordings: Recording[];
  /** La prise qui attend sa découpe ; son sens reste à finir. */
  uncut?: Uncut;
  /** Le serveur ne reconnaît plus la réservation : les vidéos restent dans le téléphone. */
  isLost?: boolean;
}

export type EssayState = "computing" | "done" | "rejected" | "interrupted";

/** Une rue dont le serveur a les vidéos : ce que « Mes missions » en montre (E02-REQ-16). */
export interface SentMission {
  missionId: string;
  reservationId: string;
  pseudo?: string;
  name: string;
  lengthM: number;
  line: Line;
  state: EssayState;
  /** Code du refus. */
  rejection: string | null;
  sizeBytes: number;
}

/** Une session ouverte sur un serveur. Le mot de passe, lui, n'est jamais gardé. */
export interface Session {
  /** L'adresse où elle a été ouverte : le jeton ne part nulle part ailleurs. */
  server: string;
  pseudo: string;
  /** Secret : reste dans l'application, la page ne le reçoit jamais. */
  token: string;
}

/** Ce qui ne se montre qu'une fois (E08-REQ-02 à 04 et 11). */
export interface Seen {
  intro: boolean;
  gestures: boolean;
  access: boolean;
  /** La proposition des notifications a eu sa réponse. */
  notifications: boolean;
}

/** Les annonces d'une rue : prête, vidéo refusée, envoi terminé (E08-REQ-13). */
export const NOTICE_KINDS = ["ready", "rejected", "sent"] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];
export type NoticeChoices = Record<NoticeKind, boolean>;

export interface NoticeMemory {
  choices: NoticeChoices;
  /** Les résultats déjà passés, annoncés ou non : aucun ne ressort (E08-REQ-12). */
  told: string[];
}

/** Une réservation demandée dont la réponse n'est pas arrivée : sa clé permet de la redemander. */
export interface Asked {
  /** Le serveur et le pseudo de la demande : elle ne se rejoue qu'avec eux. */
  server: string;
  pseudo: string;
  missionId: string;
  key: string;
}

export interface State {
  version: 1;
  /** `http://hôte:port`, ou `null` tant que la personne ne l'a pas saisie. */
  server: string | null;
  held: HeldMission[];
  sent: SentMission[];
  asked: Asked[];
  session: Session | null;
  seen: Seen;
  prefs: Preferences;
  notices: NoticeMemory;
}
