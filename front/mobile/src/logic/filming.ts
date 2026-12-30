/** Un tournage (E02-REQ-04 à 07) : les réglages choisis, puis les états jusqu'à la vidéo gardée.
 * Aucun appel au serveur (INV-7). La caméra est un module Kotlin, remplacé dans les tests. */
import type { Store } from "./store.ts";

export const MAX_SEGMENT_MS = 60_000;
/** La caméra met un instant à s'arrêter : on s'arrête un peu avant pour rester sous la limite. */
export const STOP_MARGIN_MS = 500;
/** La caméra s'arrête seule, et dit « limite » ; la minuterie de l'application passe juste après. */
const BACKUP_DELAY_MS = 200;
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

export type StopReason = "stopped" | "limit" | "interrupted" | "storage";

/** Ce que la caméra rend une fois le fichier écrit. */
export interface CameraResult {
  durationMs: number;
  sizeBytes: number;
  reason: StopReason;
  /** Le fichier du gyroscope a été écrit. */
  gyroscope: boolean;
}

export type Filming =
  | { phase: "ready" }
  | { phase: "starting" }
  | { phase: "recording"; startedAt: number }
  | { phase: "saving" }
  | { phase: "saved"; durationMs: number; sizeBytes: number; reason: StopReason }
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
  camera: CameraPort;
  files: VideoFiles;
  store: Store;
  /** La position du téléphone, quand il la donne (E02-REQ-15). */
  place?: () => Place | null;
  now?: () => number;
}

export interface FilmingSession {
  get(): Filming;
  subscribe(listener: () => void): () => void;
  record(capabilities: Capabilities | null, metering: Metering | null): Promise<void>;
  stop(): Promise<void>;
  finished(result: CameraResult): void;
  failed(): void;
}

export function createFilming({
  missionId,
  camera,
  files,
  store,
  place = () => null,
  now = Date.now,
}: FilmingDeps): FilmingSession {
  let state: Filming = { phase: "ready" };
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let names: { video: string; gyro: string | null } | null = null;
  let start: Place | null = null;

  function set(next: Filming): void {
    state = next;
    for (const listener of listeners) listener();
  }

  function discard(): void {
    if (!names) return;
    files.delete(missionId, names.video);
    if (names.gyro) files.delete(missionId, names.gyro);
    names = null;
  }

  function failed(): void {
    if (!names) return;
    clearTimeout(timer);
    discard();
    set({ phase: "failed" });
  }

  async function stop(): Promise<void> {
    if (state.phase !== "recording") return;
    clearTimeout(timer);
    set({ phase: "saving" });
    await camera.stop().catch(failed);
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

    async record(capabilities, metering) {
      if (state.phase !== "ready" && state.phase !== "failed") return;
      if (!store.find(missionId)) return;
      const settings = chooseSettings(capabilities, metering);
      const stem = `aller-${now()}`;
      names = { video: `${stem}.mp4`, gyro: settings.gyroscope ? `${stem}.gyro.csv` : null };
      start = place();
      set({ phase: "starting" });
      const maxDurationMs = MAX_SEGMENT_MS - STOP_MARGIN_MS;
      try {
        await camera.record({
          ...settings,
          videoUri: files.videoUri(missionId, names.video),
          gyroUri: names.gyro && files.videoUri(missionId, names.gyro),
          maxDurationMs,
        });
      } catch {
        failed();
        return;
      }
      // La caméra peut avoir déjà fini.
      if ((state as Filming).phase !== "starting") return;
      set({ phase: "recording", startedAt: now() });
      // Cette minuterie tient la limite si la caméra ne le fait pas.
      timer = setTimeout(stop, maxDurationMs + BACKUP_DELAY_MS);
    },

    finished({ durationMs, sizeBytes, reason, gyroscope }) {
      if (!names) return;
      clearTimeout(timer);
      if (durationMs <= 0 || sizeBytes <= 0 || !store.find(missionId)) return failed();
      const { video, gyro } = names;
      // L'ancienne vidéo n'est effacée qu'une fois la nouvelle gardée.
      const replaced = store.addRecording(missionId, {
        direction: "out",
        position: 0,
        file: video,
        gyroFile: gyroscope ? gyro : null,
        durationMs,
        sizeBytes,
        recordedAt: new Date(now()).toISOString(),
        // Le point A ; à défaut, là où la personne est arrivée.
        ...(start ?? place()),
      });
      if (gyro && !gyroscope) files.delete(missionId, gyro);
      if (replaced) {
        files.delete(missionId, replaced.file);
        if (replaced.gyroFile) files.delete(missionId, replaced.gyroFile);
      }
      names = null;
      set({ phase: "saved", durationMs, sizeBytes, reason });
    },
  };
}
