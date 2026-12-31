/** L'envoi des vidéos (E02-REQ-08 à 13) : quoi envoyer, quand reprendre, quand recréer, et quand
 * le téléphone peut effacer. Le protocole tus lui-même est dans le module Kotlin, remplacé dans les
 * tests.
 *
 * Rien ne part avant que l'aller et le retour soient filmés : le serveur attend le nombre total
 * de morceaux de la rue.
 *
 * Une vidéo ne s'efface que lorsque le serveur liste son morceau parmi ceux de l'essai : la fin d'un
 * envoi ne suffit pas. */
import { type Api, ApiError, type Essay, Unreachable } from "./api.ts";
import type { VideoFiles } from "./filming.ts";
import { nextTake } from "./format.ts";
import type { Store } from "./store.ts";
import type { EssayState, HeldMission, Recording, Upload } from "./types.ts";

export interface UploadJob {
  /** Désigne la vidéo : la même d'un essai à l'autre, pour ne pas l'envoyer deux fois. */
  key: string;
  fileUri: string;
  /** Adresse de création des envois. */
  endpoint: string;
  /** Envoi déjà créé, à reprendre ; `null` pour en créer un. */
  url: string | null;
  metadata: Record<string, string>;
  /** Nom de la rue, pour la notification. */
  title: string;
}

export interface UploaderPort {
  /** Met en file, même application quittée des yeux. Sans effet si la clé y est déjà. */
  enqueue(job: UploadJob): Promise<void>;
  cancel(key: string): Promise<void>;
  /** Les clés en file ou en cours d'envoi. */
  active(): Promise<string[]>;
}

export type UploadEvent =
  | { type: "url"; key: string; url: string }
  | { type: "progress"; key: string; sentBytes: number }
  | { type: "finished"; key: string }
  /** `status` : le refus HTTP du serveur, ou 0 quand la connexion a coupé. */
  | { type: "failed"; key: string; status: number };

/** Ce qui se passe en ce moment, sans être écrit dans le téléphone. */
export interface Live {
  active: ReadonlySet<string>;
  sentBytes: Readonly<Record<string, number>>;
}

export interface Uploads {
  /** Le tour régulier, quand l'application est à l'écran. */
  sync(): Promise<void>;
  /** Le même tour sans rien envoyer : au réveil en arrière-plan, où l'on ne fait que demander ce
   * que deviennent les rues (E08-REQ-12). */
  check(): Promise<void>;
  handle(event: UploadEvent): Promise<void>;
  cancel(missionId: string): Promise<void>;
  /** Rien ne part de cette mission tant que la caméra la filme, ou que son compte se supprime ;
   * rend de quoi la relâcher. */
  hold(missionId: string): () => void;
  live(): Live;
  subscribe(listener: () => void): () => void;
}

export interface UploadDeps {
  store: Store;
  api: () => Api;
  uploader: UploaderPort;
  files: VideoFiles;
}

export const uploadKey = (missionId: string, recording: Recording) =>
  `${missionId}/${recording.file}`;

const isListed = (essay: Essay, { direction, position }: Recording) =>
  essay.captures.some((c) => c.direction === direction && c.position === position);

function essayState(essay: Essay): EssayState {
  if (essay.state === "rejected" || essay.state === "done") return essay.state;
  return essay.captures.some((c) => c.taskState === "failed") ? "interrupted" : "computing";
}

export function createUploads({ store, api, uploader, files }: UploadDeps): Uploads {
  let live: Live = { active: new Set(), sentBytes: {} };
  const listeners = new Set<() => void>();
  /** Échecs : pas de nouvel essai avant le prochain tour. */
  const heldBack = new Set<string>();
  const filming = new Set<string>();
  let running: Promise<void> | null = null;
  let again = false;
  /** Un envoi est demandé pour le tour à venir. */
  let isPostAsked = false;

  function setLive(next: Live): void {
    live = next;
    for (const listener of listeners) listener();
  }

  function setActive(key: string, isActive: boolean): void {
    const active = new Set(live.active);
    const sentBytes = { ...live.sentBytes };
    if (isActive) active.add(key);
    else {
      active.delete(key);
      delete sentBytes[key];
    }
    setLive({ active, sentBytes });
  }

  function locate(key: string): { mission: HeldMission; recording: Recording } | null {
    for (const mission of store.get().held) {
      const recording = mission.recordings.find((r) => uploadKey(mission.missionId, r) === key);
      if (recording) return { mission, recording };
    }
    return null;
  }

  function setUpload(missionId: string, file: string, change: Partial<Upload>): void {
    store.update(missionId, (mission) => ({
      ...mission,
      recordings: mission.recordings.map((recording) =>
        recording.file === file
          ? { ...recording, upload: { ...recording.upload!, ...change } }
          : recording,
      ),
    }));
  }

  /** `null` : le serveur répond autre chose, on ne conclut rien. */
  async function ask(reservationId: string): Promise<Essay | "unknown" | null> {
    try {
      return await api().reservation(reservationId);
    } catch (error) {
      if (error instanceof Unreachable) throw error;
      return error instanceof ApiError && error.status === 404 ? "unknown" : null;
    }
  }

  /** Ce que la réponse du serveur change dans le téléphone. */
  function apply(missionId: string, essay: Essay | "unknown"): void {
    if (essay === "unknown") {
      store.update(missionId, (mission) => ({ ...mission, isLost: true }));
      return;
    }
    const before = store.find(missionId);
    if (!before) return;
    const arrived = before.recordings.filter(
      (r) => r.upload && !r.upload.isReceived && isListed(essay, r),
    );
    store.update(missionId, ({ isLost: _, ...mission }) => mission);
    for (const recording of arrived) {
      // La mémoire d'abord : une coupure laisse au pire un fichier de trop.
      setUpload(missionId, recording.file, { isReceived: true, url: null });
      files.delete(missionId, recording.file);
      if (recording.gyroFile) files.delete(missionId, recording.gyroFile);
    }
    const mission = store.find(missionId)!;
    const [first] = mission.recordings;
    const isComplete =
      mission.recordings.every((r) => r.upload?.isReceived) &&
      mission.recordings.length >= (first?.upload?.segmentCount ?? Infinity);
    if (essay.state !== "rejected" && !isComplete) return;
    // Après un refus, les morceaux pas encore reçus ne partiront plus : la rue se refilme.
    const stranded = mission.recordings.filter((r) => !r.upload?.isReceived);
    store.send({
      missionId,
      reservationId: mission.reservationId,
      pseudo: mission.pseudo,
      name: mission.name,
      lengthM: mission.lengthM,
      line: mission.line,
      state: essayState(essay),
      rejection: essay.rejection,
      sizeBytes: mission.recordings.reduce((total, r) => total + r.sizeBytes, 0),
    });
    for (const recording of stranded) {
      const key = uploadKey(missionId, recording);
      void uploader.cancel(key).catch(() => {});
      setActive(key, false);
      files.delete(missionId, recording.file);
      if (recording.gyroFile) files.delete(missionId, recording.gyroFile);
    }
  }

  async function post(mission: HeldMission, recording: Recording, server: string): Promise<void> {
    const { missionId } = mission;
    const key = uploadKey(missionId, recording);
    const upload = recording.upload ?? {
      segmentCount: mission.recordings.length,
      url: null,
      sentBytes: 0,
    };
    // La marque d'abord : une vidéo remise à l'envoi ne se refilme plus.
    setUpload(missionId, recording.file, upload);
    const metadata: Record<string, string> = {
      mission_id: missionId,
      reservation_token: mission.token,
      direction: recording.direction,
      position: String(recording.position),
      segment_count: String(upload.segmentCount),
      filename: recording.file,
      filetype: "video/mp4",
    };
    if (recording.latitude !== undefined && recording.longitude !== undefined) {
      metadata.latitude = String(recording.latitude);
      metadata.longitude = String(recording.longitude);
    }
    if (recording.headingDeg !== undefined) metadata.heading_deg = String(recording.headingDeg);
    setActive(key, true);
    try {
      await uploader.enqueue({
        key,
        fileUri: files.videoUri(missionId, recording.file),
        endpoint: `${server}/api/files`,
        // Le serveur a pu changer d'adresse : seul le chemin de l'envoi compte.
        url: upload.url && server + upload.url.replace(/^https?:\/\/[^/]+/, ""),
        metadata,
        title: mission.name,
      });
    } catch {
      heldBack.add(key);
      setActive(key, false);
    }
  }

  async function pass(canPost: boolean): Promise<void> {
    const { server, held } = store.get();
    if (!server) return;
    setLive({ ...live, active: new Set(await uploader.active()) });

    for (const filmed of held) {
      const { missionId, reservationId } = filmed;
      if (nextTake(filmed)) continue;
      const essay = await ask(reservationId);
      // La rue a pu être abandonnée pendant la demande.
      if (essay === null || store.find(missionId)?.reservationId !== reservationId) continue;
      apply(missionId, essay);
      const mission = store.find(missionId);
      if (!canPost || !mission || essay === "unknown" || filming.has(missionId)) continue;
      for (const recording of mission.recordings) {
        const key = uploadKey(missionId, recording);
        if (recording.upload?.isReceived || isListed(essay, recording)) continue;
        if (live.active.has(key) || heldBack.has(key)) continue;
        // Un envoi précédent a laissé le temps d'abandonner la rue, ou de supprimer le compte.
        const current = store.find(missionId);
        if (!current || filming.has(missionId)) break;
        await post(current, recording, server);
      }
    }

    for (const { reservationId, state } of store.get().sent) {
      if (state !== "computing" && state !== "interrupted") continue;
      const essay = await ask(reservationId);
      if (essay === null || essay === "unknown") continue;
      store.updateSent(reservationId, { state: essayState(essay), rejection: essay.rejection });
    }
  }

  /** Un tour à la fois ; une demande pendant un tour en lance un autre juste après. */
  function run(canPost = true): Promise<void> {
    isPostAsked ||= canPost;
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          const isPosting = isPostAsked;
          isPostAsked = false;
          await pass(isPosting);
        } while (again);
      } catch (error) {
        // Sans serveur, tout attend le prochain tour.
        if (!(error instanceof Unreachable)) throw error;
      } finally {
        running = null;
        // Une demande restée sans tour ne doit pas faire envoyer le prochain réveil.
        isPostAsked = false;
      }
    })();
    return running;
  }

  return {
    live: () => live,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sync() {
      heldBack.clear();
      return run();
    },
    check: () => run(false),
    async handle(event) {
      const found = locate(event.key);
      if (event.type === "progress") {
        setLive({
          active: new Set(live.active).add(event.key),
          sentBytes: { ...live.sentBytes, [event.key]: event.sentBytes },
        });
        return;
      }
      if (event.type === "url") {
        if (found?.recording.upload) {
          setUpload(found.mission.missionId, found.recording.file, { url: event.url });
        }
        return;
      }
      const sent = live.sentBytes[event.key];
      setActive(event.key, false);
      if (!found?.recording.upload) return;
      const { missionId } = found.mission;
      const { file, sizeBytes, upload } = found.recording;
      if (event.type === "finished") {
        heldBack.add(event.key);
        // Si le serveur n'a pas la vidéo malgré tout, le prochain tour recrée l'envoi.
        setUpload(missionId, file, { url: null, sentBytes: sizeBytes });
        return run();
      }
      // E02-REQ-13 : le serveur ne connaît plus l'envoi, il est recréé tout de suite.
      const isForgotten = (event.status === 404 || event.status === 410) && upload.url !== null;
      if (isForgotten) setUpload(missionId, file, { url: null, sentBytes: 0 });
      else {
        heldBack.add(event.key);
        setUpload(missionId, file, { sentBytes: sent ?? upload.sentBytes });
      }
      if (event.status !== 0) return run();
    },
    async cancel(missionId) {
      for (const recording of store.find(missionId)?.recordings ?? []) {
        const key = uploadKey(missionId, recording);
        await uploader.cancel(key);
        setActive(key, false);
      }
    },
    hold(missionId) {
      filming.add(missionId);
      return () => {
        filming.delete(missionId);
      };
    },
  };
}
