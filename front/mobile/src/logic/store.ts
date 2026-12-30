/** Ce que l'application garde d'un lancement à l'autre : un seul fichier JSON. */
import type { HeldMission, Recording, SentMission, State } from "./types.ts";

export interface StateStorage {
  /** Contenus à essayer, du meilleur au dernier recours. */
  read(): string[];
  /** Remplace le contenu d'un coup : une coupure laisse l'ancien ou le nouveau. */
  write(content: string): void;
}

export interface Store {
  get(): State;
  subscribe(listener: () => void): () => void;
  find(missionId: string): HeldMission | undefined;
  setServer(server: string): void;
  /** Garde une réservation ; l'ancien essai de la rue disparaît de la liste. */
  keep(mission: HeldMission): void;
  forget(missionId: string): void;
  /** La mission quitte les réservées : le serveur a ses vidéos. */
  send(mission: SentMission): void;
  /** Sans effet si rien ne change. */
  update(missionId: string, change: (mission: HeldMission) => HeldMission): void;
  updateSent(reservationId: string, change: Partial<SentMission>): void;
  /** Rend l'enregistrement remplacé, dont les fichiers sont à effacer. */
  addRecording(missionId: string, recording: Recording): Recording | undefined;
}

const EMPTY: State = { version: 1, server: null, held: [], sent: [] };

function parse(content: string): State | null {
  try {
    const value = JSON.parse(content) as Partial<State> | null;
    if (value?.version !== 1 || !Array.isArray(value.held)) return null;
    const server = typeof value.server === "string" ? value.server : null;
    // `sent` manque dans un fichier écrit avant l'envoi.
    return { version: 1, server, held: value.held, sent: Array.isArray(value.sent) ? value.sent : [] };
  } catch {
    return null;
  }
}

export function createStore(storage: StateStorage): Store {
  let state = storage.read().map(parse).find((value) => value !== null) ?? EMPTY;
  const listeners = new Set<() => void>();

  /** L'écriture d'abord : si elle échoue, rien ne change. */
  function set(next: State): void {
    storage.write(JSON.stringify(next));
    state = next;
    for (const listener of listeners) listener();
  }

  const find = (missionId: string) => state.held.find((mission) => mission.missionId === missionId);

  return {
    get: () => state,
    find,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setServer: (server) => set({ ...state, server }),
    keep(mission) {
      const others = state.held.filter((held) => held.missionId !== mission.missionId);
      const sent = state.sent.filter((old) => old.missionId !== mission.missionId);
      set({ ...state, held: [...others, mission], sent });
    },
    send(mission) {
      set({
        ...state,
        held: state.held.filter((held) => held.missionId !== mission.missionId),
        sent: [mission, ...state.sent.filter((old) => old.missionId !== mission.missionId)],
      });
    },
    update(missionId, change) {
      const mission = find(missionId);
      if (!mission) return;
      const next = change(mission);
      if (JSON.stringify(next) === JSON.stringify(mission)) return;
      set({ ...state, held: state.held.map((held) => (held === mission ? next : held)) });
    },
    updateSent(reservationId, change) {
      const mission = state.sent.find((sent) => sent.reservationId === reservationId);
      if (!mission) return;
      const next = { ...mission, ...change };
      if (JSON.stringify(next) === JSON.stringify(mission)) return;
      set({ ...state, sent: state.sent.map((sent) => (sent === mission ? next : sent)) });
    },
    forget(missionId) {
      if (!find(missionId)) return;
      set({ ...state, held: state.held.filter((held) => held.missionId !== missionId) });
    },
    addRecording(missionId, recording) {
      const mission = find(missionId);
      if (!mission) return undefined;
      const same = (other: Recording) =>
        other.direction === recording.direction && other.position === recording.position;
      const replaced = mission.recordings.find(same);
      const recordings = [...mission.recordings.filter((other) => !same(other)), recording];
      set({
        ...state,
        held: state.held.map((held) => (held === mission ? { ...mission, recordings } : held)),
      });
      return replaced;
    },
  };
}
