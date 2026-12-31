/** Ce que l'application garde d'un lancement à l'autre : un seul fichier JSON. */
import { type Preferences, readPreferences } from "./preferences.ts";
import type {
  Asked,
  Direction,
  HeldMission,
  NoticeChoices,
  NoticeMemory,
  Recording,
  Seen,
  SentMission,
  Session,
  State,
} from "./types.ts";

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
  markSeen(what: keyof Seen): void;
  /** La langue et le thème choisis dans les réglages. */
  setPreferences(change: Partial<Preferences>): void;
  setNoticeChoices(change: Partial<NoticeChoices>): void;
  /** Ces résultats sont passés : ils ne s'annonceront plus. */
  markTold(ids: string[]): void;
  /** `null` : déconnecté. */
  setSession(session: Session | null): void;
  /** Note une réservation avant de la demander. */
  ask(asked: Asked): void;
  unask(asked: Asked): void;
  /** Garde une réservation ; l'ancien essai de la rue disparaît de la liste. */
  keep(mission: HeldMission): void;
  forget(missionId: string): void;
  /** Le compte est supprimé : d'un coup, sa session et ses rues quittent le téléphone. */
  erase(pseudo: string): void;
  /** La mission quitte les réservées : le serveur a ses vidéos. */
  send(mission: SentMission): void;
  /** Sans effet si rien ne change. */
  update(missionId: string, change: (mission: HeldMission) => HeldMission): void;
  updateSent(reservationId: string, change: Partial<SentMission>): void;
  /** Remplace d'un coup les morceaux d'un sens par ceux d'un nouveau tournage, qui n'est plus à
   * découper ; rend les anciens, dont les fichiers sont à effacer. */
  setTake(missionId: string, direction: Direction, recordings: Recording[]): Recording[];
}

/** Un fichier écrit avant la présentation n'a pas ce champ : rien n'a été vu. */
const seenIn = (value: Partial<Seen> | undefined): Seen => ({
  intro: value?.intro === true,
  gestures: value?.gestures === true,
  access: value?.access === true,
  notifications: value?.notifications === true,
});

/** Au départ : rue prête et vidéo refusée, l'envoi terminé coupé. */
const noticesIn = (value: Partial<NoticeMemory> | undefined): NoticeMemory => ({
  choices: {
    ready: value?.choices?.ready !== false,
    rejected: value?.choices?.rejected !== false,
    sent: value?.choices?.sent === true,
  },
  told: Array.isArray(value?.told) ? value.told : [],
});

const EMPTY: State = {
  version: 1,
  server: null,
  held: [],
  sent: [],
  asked: [],
  session: null,
  seen: seenIn(undefined),
  prefs: readPreferences(undefined),
  notices: noticesIn(undefined),
};

/** La session du serveur actuel. Après un changement d'adresse, le jeton de l'ancien serveur n'est
 * pas envoyé au nouveau ; il resservira si l'ancienne adresse revient. */
export const sessionOf = ({ server, session }: State): Session | null =>
  session && session.server === server ? session : null;

/** Une rue réservée par ce pseudo. Sans compte noté, elle est tenue pour la sienne. */
export const belongsTo = (mission: { pseudo?: string }, pseudo: string): boolean =>
  mission.pseudo === undefined || mission.pseudo === pseudo;

const isSession = (value: Partial<Session> | null | undefined): value is Session =>
  typeof value?.server === "string" &&
  typeof value.pseudo === "string" &&
  typeof value.token === "string";

function parse(content: string): State | null {
  try {
    const value = JSON.parse(content) as Partial<State> | null;
    if (value?.version !== 1 || !Array.isArray(value.held)) return null;
    const server = typeof value.server === "string" ? value.server : null;
    // `sent` manque dans un fichier écrit avant l'envoi, `session` avant les comptes.
    const sent = Array.isArray(value.sent) ? value.sent : [];
    const asked = Array.isArray(value.asked) ? value.asked : [];
    const session = isSession(value.session) ? value.session : null;
    const [seen, prefs] = [seenIn(value.seen), readPreferences(value.prefs)];
    const notices = noticesIn(value.notices);
    return { version: 1, server, held: value.held, sent, asked, session, seen, prefs, notices };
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
  const isSame = (a: Asked, b: Asked) =>
    a.server === b.server && a.pseudo === b.pseudo && a.missionId === b.missionId;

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
    markSeen: (what) => set({ ...state, seen: { ...state.seen, [what]: true } }),
    setSession: (session) => set({ ...state, session }),
    ask: (asked) => set({ ...state, asked: [...state.asked.filter((old) => !isSame(old, asked)), asked] }),
    unask: (asked) => set({ ...state, asked: state.asked.filter((old) => !isSame(old, asked)) }),
    setPreferences: (change) => set({ ...state, prefs: { ...state.prefs, ...change } }),
    setNoticeChoices(change) {
      const choices = { ...state.notices.choices, ...change };
      set({ ...state, notices: { ...state.notices, choices } });
    },
    markTold(ids) {
      const told = [...new Set([...state.notices.told, ...ids])];
      if (told.length === state.notices.told.length) return;
      set({ ...state, notices: { ...state.notices, told } });
    },
    erase(pseudo) {
      const held = state.held.filter((mission) => !belongsTo(mission, pseudo));
      const sent = state.sent.filter((mission) => !belongsTo(mission, pseudo));
      const asked = state.asked.filter((other) => other.pseudo !== pseudo || other.server !== state.server);
      set({ ...state, held, sent, asked, session: null });
    },
    keep(mission) {
      const others = state.held.filter((held) => held.missionId !== mission.missionId);
      const sent = state.sent.filter((old) => old.missionId !== mission.missionId);
      // La rue est à ce téléphone : les demandes restées sans réponse n'ont plus d'objet.
      const asked = state.asked.filter(
        (other) => other.missionId !== mission.missionId || other.server !== state.server,
      );
      set({ ...state, held: [...others, mission], sent, asked });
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
    setTake(missionId, direction, take) {
      const mission = find(missionId);
      if (!mission) return [];
      const replaced = mission.recordings.filter((other) => other.direction === direction);
      const recordings = [...mission.recordings.filter((other) => other.direction !== direction), ...take];
      const { uncut, ...rest } = mission;
      const next = { ...rest, ...(uncut && uncut.direction !== direction ? { uncut } : null), recordings };
      set({ ...state, held: state.held.map((held) => (held === mission ? next : held)) });
      return replaced;
    },
  };
}
