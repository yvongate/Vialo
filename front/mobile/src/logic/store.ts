/** Ce que l'application garde d'un lancement à l'autre : un seul fichier JSON. */
import type { HeldMission, Recording, State } from "./types.ts";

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
  keep(mission: HeldMission): void;
  forget(missionId: string): void;
  /** Rend l'enregistrement remplacé, dont les fichiers sont à effacer. */
  addRecording(missionId: string, recording: Recording): Recording | undefined;
}

const EMPTY: State = { version: 1, server: null, held: [] };

function parse(content: string): State | null {
  try {
    const value = JSON.parse(content) as Partial<State> | null;
    if (value?.version !== 1 || !Array.isArray(value.held)) return null;
    const server = typeof value.server === "string" ? value.server : null;
    return { version: 1, server, held: value.held };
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
      set({ ...state, held: [...others, mission] });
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
