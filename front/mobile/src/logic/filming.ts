/** Le tournage d'un sens (E02-REQ-04 à 07, E05-REQ-01, 02, 07, 11 et 12) : les réglages choisis,
 * puis les états jusqu'aux morceaux gardés. Aucun appel au serveur (INV-7). La caméra et la découpe sont des
 * modules Kotlin, remplacés dans les tests. */
import { isTooShort, mayNeedCuts, planCuts, SEGMENT_MS } from "./cutting.ts";
import { createWalk, type Fix, isPrecise } from "./distance.ts";
import type { MissionFiles } from "./missions.ts";
import type { Store } from "./store.ts";
import type { Direction, Recording, Uncut } from "./types.ts";

/** Un sens dure 30 minutes au plus. */
export const MAX_TAKE_MS = 30 * 60_000;
/** La limite s'annonce deux minutes avant. */
export const WARNING_MS = 2 * 60_000;
/** La caméra s'arrête seule, et dit « limite » ; la minuterie de l'application passe juste après. */
const BACKUP_DELAY_MS = 200;
/** Un tour sur soi s'arrête de lui-même : plus long, il ne tiendrait pas avec la marche dans un
 * morceau d'une minute. */
export const TURN_MAX_MS = 18_000;
/** Un capteur muet plus longtemps : sa mesure est cachée (AD-11). */
export const FIX_LOST_MS = 10_000;
export const GYRO_LOST_MS = 2_000;
/** 1/500 s : en marchant, le flou de mouvement reste sous le pixel à quelques mètres. */
export const SHORT_EXPOSURE_NS = 2_000_000;

export interface Range {
  min: number;
  max: number;
}

/** Ce que la caméra et le téléphone permettent. */
export interface Capabilities {
  /** `null` : la pose ne se règle pas à la main. */
  exposureNs: Range | null;
  iso: Range | null;
  videoStabilizationOff: boolean;
  opticalStabilizationOff: boolean;
  gyroscope: boolean;
}

/** La pose que la caméra choisit seule, juste avant le départ. */
export interface Metering {
  exposureNs: number;
  iso: number;
}

export interface Settings {
  exposureNs: number | null;
  iso: number | null;
  videoStabilizationOff: boolean;
  opticalStabilizationOff: boolean;
  gyroscope: boolean;
}

export interface RecordOptions extends Settings {
  videoUri: string;
  gyroUri: string | null;
  maxDurationMs: number;
}

const clamp = (value: number, { min, max }: Range) => Math.min(max, Math.max(min, value));

/** Pose courte à même luminosité : la sensibilité monte d'autant. Dans la pénombre, la pose
 * s'allonge jusqu'à ce que la sensibilité maximale suffise. */
function shortExposure(capabilities: Capabilities | null, metering: Metering | null) {
  const exposures = capabilities?.exposureNs;
  const isos = capabilities?.iso;
  if (!exposures || !isos || !metering || metering.exposureNs <= 0 || metering.iso <= 0) return null;
  const light = metering.exposureNs * metering.iso;
  const wanted = Math.min(SHORT_EXPOSURE_NS, metering.exposureNs);
  const exposureNs = Math.round(clamp(Math.max(wanted, light / isos.max), exposures));
  return { exposureNs, iso: Math.round(clamp(light / exposureNs, isos)) };
}

/** Ce qui manque reste en automatique (E02-REQ-06). */
export function chooseSettings(
  capabilities: Capabilities | null,
  metering: Metering | null,
): Settings {
  const exposure = shortExposure(capabilities, metering);
  return {
    exposureNs: exposure?.exposureNs ?? null,
    iso: exposure?.iso ?? null,
    videoStabilizationOff: capabilities?.videoStabilizationOff ?? false,
    opticalStabilizationOff: capabilities?.opticalStabilizationOff ?? false,
    gyroscope: capabilities?.gyroscope ?? false,
  };
}

export interface CameraPort {
  /** Résolu quand l'enregistrement a commencé. */
  record(options: RecordOptions): Promise<void>;
  stop(): Promise<void>;
}

/** Découpe une vidéo sans la réencoder. */
export interface SplitterPort {
  /** Les instants des images clés, en millisecondes depuis le début. */
  keyframes(videoUri: string): Promise<number[]>;
  /** Un fichier de sortie de plus que de coupes ; rend leurs tailles en octets. */
  split(videoUri: string, cutsMs: number[], outputUris: string[]): Promise<number[]>;
}

export type StopReason = "stopped" | "limit" | "interrupted" | "storage";

/** Ce que la caméra rend une fois le fichier écrit. */
export interface CameraResult {
  durationMs: number;
  sizeBytes: number;
  reason: StopReason;
  /** Le fichier du gyroscope a été écrit. */
  gyroscope: boolean;
}

/** Le tour sur soi demandé : au départ ou à l'arrivée. */
export type Turn = "start" | "end";

export type Filming =
  | { phase: "ready" }
  | { phase: "starting" }
  | {
      phase: "recording";
      startedAt: number;
      /** `null` : la personne marche. */
      turn: Turn | null;
      /** L'angle parcouru pendant le tour ; `null` tant que le gyroscope ne répond pas. */
      degrees: number | null;
      /** La distance marchée ; `null` pendant un tour, ou sans position assez précise. */
      metres: number | null;
      /** Plus que deux minutes avant la limite. */
      isNearLimit: boolean;
    }
  | { phase: "saving" }
  | { phase: "saved"; durationMs: number; sizeBytes: number; reason: StopReason }
  /** Moins de 20 secondes de marche : rien n'est gardé. */
  | { phase: "tooShort" }
  /** La vidéo n'a pas pu être découpée ou gardée : elle est encore là, entière. `isNoted` : elle se
   * reprendra même après avoir quitté l'écran. */
  | { phase: "uncut"; isNoted: boolean }
  | { phase: "failed" };

export interface VideoFiles {
  /** Adresse d'un fichier dans le dossier de la mission, créé au besoin. */
  videoUri(missionId: string, name: string): string;
  delete(missionId: string, name: string): void;
}

export interface Place {
  latitude: number;
  longitude: number;
}

export interface FilmingDeps {
  missionId: string;
  direction: Direction;
  /** La durée d'un sens, abaissée pour les essais. */
  maxTakeMs?: number;
  camera: CameraPort;
  splitter: SplitterPort;
  files: VideoFiles & MissionFiles;
  store: Store;
  /** La position du téléphone, quand il la donne (E02-REQ-15). */
  place?: () => Place | null;
  now?: () => number;
}

export interface FilmingSession {
  get(): Filming;
  subscribe(listener: () => void): () => void;
  record(capabilities: Capabilities | null, metering: Metering | null): Promise<void>;
  /** « Terminer l'aller » : la caméra continue pour le tour sur soi de l'arrivée. */
  finish(): void;
  /** Passe le tour, ou le déclare fini. */
  endTurn(): Promise<void>;
  /** L'orientation du téléphone, en degrés cumulés depuis le début de l'enregistrement. */
  turned(yawDegrees: number): void;
  /** Une position du GPS. */
  located(fix: Fix): void;
  /** Arrête la caméra tout de suite. */
  stop(): Promise<void>;
  finished(result: CameraResult): Promise<void>;
  failed(): void;
  /** Recommence la découpe qui a échoué. */
  retry(): Promise<void>;
  /** Efface la vidéo qui attend sa découpe, pour la refilmer. */
  drop(): void;
}

interface Take {
  video: string;
  gyro: string | null;
  /** Le point A. */
  start: Place | null;
  startedAt: number;
  /** Fin du tour au départ, et début de celui de l'arrivée, depuis le début de la vidéo. */
  walkStartMs: number | null;
  walkEndMs: number | null;
}

interface Piece {
  file: string;
  durationMs: number;
  sizeBytes: number;
}

export function createFilming({
  missionId,
  direction,
  maxTakeMs = MAX_TAKE_MS,
  camera,
  splitter,
  files,
  store,
  place = () => null,
  now = Date.now,
}: FilmingDeps): FilmingSession {
  /** La vidéo écrite, tant qu'elle reste à ranger ; celle d'un passage précédent se reprend. */
  const waiting = store.find(missionId)?.uncut;
  let written: Uncut | null = waiting?.direction === direction ? waiting : null;
  let state: Filming = written ? { phase: "uncut", isNoted: true } : { phase: "ready" };
  const listeners = new Set<() => void>();
  let limit: ReturnType<typeof setTimeout> | undefined;
  let turnLimit: ReturnType<typeof setTimeout> | undefined;
  let warning: ReturnType<typeof setTimeout> | undefined;
  /** La minuterie de l'application a arrêté la caméra, qui dira seulement « arrêtée ». */
  let isLimitReached = false;
  /** La prise en cours d'enregistrement. */
  let take: Take | null = null;
  let yaw = 0;
  let turnYaw = 0;
  /** La dernière position précise, et le compte de la marche en cours. */
  let fix: Fix | null = null;
  let walked: ReturnType<typeof createWalk> | null = null;
  /** Leurs minuteries courent tant que les capteurs répondent. */
  let fixLost: ReturnType<typeof setTimeout> | undefined;
  let gyroLost: ReturnType<typeof setTimeout> | undefined;
  let hasGyro = false;

  function set(next: Filming): void {
    state = next;
    for (const listener of listeners) listener();
  }

  /** Change les mesures de l'écran, s'il y a lieu. */
  function show(change: { degrees?: number | null; metres?: number | null }): void {
    if (state.phase !== "recording") return;
    const next = { ...state, ...change };
    if (next.degrees !== state.degrees || next.metres !== state.metres) set(next);
  }

  function clearTimers(): void {
    clearTimeout(limit);
    clearTimeout(turnLimit);
    clearTimeout(warning);
    clearTimeout(fixLost);
    clearTimeout(gyroLost);
  }

  function discard(): void {
    if (!take) return;
    files.delete(missionId, take.video);
    if (take.gyro) files.delete(missionId, take.gyro);
    take = null;
  }

  /** Efface un fichier devenu inutile : s'il résiste, le reste continue. */
  function remove(name: string): void {
    try {
      files.delete(missionId, name);
    } catch (error) {
      console.warn(error);
    }
  }

  /** Note la prise à découper dans le téléphone ; `false` : il ne peut pas l'écrire. */
  function note(): boolean {
    try {
      store.update(missionId, (mission) => ({ ...mission, uncut: written! }));
      return true;
    } catch {
      return false;
    }
  }

  function failed(): void {
    // Une fois la vidéo écrite, une panne de la caméra ne la concerne plus.
    if (!take) return;
    clearTimers();
    discard();
    set({ phase: "failed" });
  }

  async function stop(): Promise<void> {
    if (state.phase !== "recording") return;
    clearTimers();
    set({ phase: "saving" });
    await camera.stop().catch(failed);
  }

  function beginTurn(turn: Turn, startedAt: number): void {
    turnYaw = yaw;
    const isNearLimit = state.phase === "recording" && state.isNearLimit;
    set({ phase: "recording", startedAt, turn, degrees: hasGyro ? 0 : null, metres: null, isNearLimit });
    turnLimit = setTimeout(endTurn, TURN_MAX_MS);
  }

  async function endTurn(): Promise<void> {
    if (state.phase !== "recording" || !state.turn || !take) return;
    clearTimeout(turnLimit);
    if (state.turn === "end") return stop();
    take.walkStartMs = now() - take.startedAt;
    walked = createWalk(fix);
    set({ ...state, turn: null, degrees: null, metres: fix ? 0 : null });
  }

  /** Garde les morceaux, puis efface les anciennes vidéos : jamais avant. */
  function keep(pieces: Piece[]): void {
    const { video, gyro, gyroscope, start, reason, recordedAt } = written!;
    const recordings = pieces.map(
      (piece, position): Recording => ({
        direction,
        position,
        ...piece,
        gyroFile: position === 0 && gyroscope ? gyro : null,
        recordedAt,
        // Les morceaux suivants n'ont pas de position.
        ...(position === 0 ? start : null),
      }),
    );
    const replaced = store.setTake(missionId, direction, recordings);
    if (gyro && !gyroscope) remove(gyro);
    for (const old of replaced) {
      remove(old.file);
      if (old.gyroFile) remove(old.gyroFile);
    }
    if (!pieces.some((piece) => piece.file === video)) remove(video);
    written = null;
    set({
      phase: "saved",
      durationMs: pieces.reduce((total, piece) => total + piece.durationMs, 0),
      sizeBytes: pieces.reduce((total, piece) => total + piece.sizeBytes, 0),
      reason,
    });
  }

  const pieceName = (video: string, index: number) => video.replace(/\.mp4$/, `-${index}.mp4`);

  async function cut(): Promise<void> {
    const { video, walk, sizeBytes } = written!;
    let names: string[] = [];
    try {
      let pieces: Piece[] = [{ file: video, durationMs: walk.durationMs, sizeBytes }];
      if (mayNeedCuts(walk)) {
        set({ phase: "saving" });
        // Notée avant : la découpe est longue, l'application peut être fermée pendant.
        note();
        const uri = files.videoUri(missionId, video);
        const cuts = planCuts(walk, await splitter.keyframes(uri));
        if (cuts.length > 0) {
          const bounds = [0, ...cuts, walk.durationMs];
          names = bounds.slice(1).map((_, i) => pieceName(video, i));
          const uris = names.map((name) => files.videoUri(missionId, name));
          const sizes = await splitter.split(uri, cuts, uris);
          if (sizes.length !== names.length || !sizes.every((size) => size > 0)) throw new Error("découpe");
          pieces = names.map((file, i) => ({ file, durationMs: bounds[i + 1] - bounds[i], sizeBytes: sizes[i] }));
        }
      }
      keep(pieces);
    } catch {
      for (const name of names) remove(name);
      set({ phase: "uncut", isNoted: note() });
    }
  }

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    stop,
    failed,
    endTurn,

    finish() {
      if (state.phase !== "recording" || state.turn || !take) return;
      take.walkEndMs = now() - take.startedAt;
      beginTurn("end", state.startedAt);
    },

    turned(yawDegrees) {
      yaw = yawDegrees;
      if (!take?.gyro) return;
      hasGyro = true;
      clearTimeout(gyroLost);
      gyroLost = setTimeout(() => {
        hasGyro = false;
        show({ degrees: null });
      }, GYRO_LOST_MS);
      if (state.phase !== "recording" || !state.turn) return;
      const degrees = Math.min(360, Math.round(Math.abs(yaw - turnYaw)));
      show({ degrees });
      if (degrees === 360) void endTurn();
    },

    located(next) {
      clearTimeout(fixLost);
      if (!isPrecise(next)) {
        fix = null;
        show({ metres: null });
        return;
      }
      fix = next;
      fixLost = setTimeout(() => {
        fix = null;
        show({ metres: null });
      }, FIX_LOST_MS);
      if (state.phase === "recording" && !state.turn && walked) show({ metres: walked(next) });
    },

    async record(capabilities, metering) {
      if (state.phase !== "ready" && state.phase !== "failed" && state.phase !== "tooShort") return;
      const mission = store.find(missionId);
      if (!mission) return;
      // Rien de gardé : ce qui traîne dans le dossier vient d'un tournage abandonné en route.
      if (mission.recordings.length === 0 && !mission.uncut) files.deleteMission(missionId);
      const settings = chooseSettings(capabilities, metering);
      const stem = `${direction === "out" ? "aller" : "retour"}-${now()}`;
      take = {
        video: `${stem}.mp4`,
        gyro: settings.gyroscope ? `${stem}.gyro.csv` : null,
        start: place(),
        startedAt: 0,
        walkStartMs: null,
        walkEndMs: null,
      };
      yaw = 0;
      hasGyro = false;
      walked = null;
      isLimitReached = false;
      set({ phase: "starting" });
      try {
        await camera.record({
          ...settings,
          videoUri: files.videoUri(missionId, take.video),
          gyroUri: take.gyro && files.videoUri(missionId, take.gyro),
          maxDurationMs: maxTakeMs,
        });
      } catch {
        failed();
        return;
      }
      // La caméra peut avoir déjà fini.
      if ((state as Filming).phase !== "starting" || !take) return;
      take.startedAt = now();
      beginTurn("start", take.startedAt);
      // Cette minuterie tient la limite si la caméra ne le fait pas.
      limit = setTimeout(() => {
        isLimitReached = true;
        void stop();
      }, maxTakeMs + BACKUP_DELAY_MS);
      warning = setTimeout(() => {
        if (state.phase === "recording") set({ ...state, isNearLimit: true });
      }, maxTakeMs - WARNING_MS);
    },

    async finished({ durationMs, sizeBytes, reason, gyroscope }) {
      if (!take) return;
      clearTimers();
      if (durationMs <= 0 || sizeBytes <= 0 || !store.find(missionId)) return failed();
      // Arrêtée pendant le tour au départ : il n'y a pas eu de marche.
      const walk = {
        durationMs,
        walkStartMs: Math.min(take.walkStartMs ?? durationMs, durationMs),
        walkEndMs: Math.min(take.walkEndMs ?? durationMs, durationMs),
      };
      if (isTooShort(walk)) {
        discard();
        set({ phase: "tooShort" });
        return;
      }
      written = {
        direction,
        video: take.video,
        gyro: take.gyro,
        gyroscope,
        walk,
        sizeBytes,
        reason: isLimitReached ? "limit" : reason,
        // Le départ ; à défaut, là où la personne est arrivée.
        start: take.start ?? place(),
        recordedAt: new Date(now()).toISOString(),
      };
      take = null;
      await cut();
    },

    async retry() {
      if (state.phase === "uncut" && written) await cut();
    },

    drop() {
      if (state.phase !== "uncut" || !written) return;
      const { video, gyro, walk } = written;
      // Les fichiers d'abord : sur un téléphone plein, c'est ce qui permet d'écrire ensuite.
      remove(video);
      if (gyro) remove(gyro);
      // Et les morceaux qu'une découpe interrompue a pu laisser.
      for (let index = 0; index <= walk.durationMs / SEGMENT_MS; index++) remove(pieceName(video, index));
      written = null;
      try {
        store.update(missionId, ({ uncut: _, ...mission }) => mission);
      } catch (error) {
        console.warn(error);
      }
      set({ phase: "ready" });
    },
  };
}
