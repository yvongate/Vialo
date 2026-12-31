/** Les annonces d'une rue (E08-REQ-11 à 13) : quand les proposer, quoi dire une seule fois, et ce
 * qu'un toucher ouvre. Rien ne passe par Internet : le téléphone crée lui-même la notification à
 * partir des réponses du serveur (AD-12). */
import { nextTake } from "./format.ts";
import { openOver, type Route, showTab } from "./navigation.ts";
import type { Store } from "./store.ts";
import type { NoticeKind, State } from "./types.ts";

export interface Notice {
  kind: NoticeKind;
  missionId: string;
  reservationId: string;
  name: string;
  /** Code du refus. */
  rejection: string | null;
}

/** Ce que la notification rapporte à l'application quand on la touche. */
export interface NoticeData {
  kind: NoticeKind;
  mission_id: string;
}

export interface Notification {
  /** Le même d'un essai à l'autre : Android remplace au lieu d'empiler. */
  id: string;
  title: string;
  body: string;
  data: NoticeData;
}

/** `blocked` : Android ne pose plus la question, seuls les réglages du téléphone peuvent l'ouvrir. */
export type Permission = "granted" | "refused" | "blocked";

export interface NotificationPort {
  isAllowed(): Promise<boolean>;
  request(): Promise<Permission>;
  show(notification: Notification): Promise<void>;
}

/** Le réveil en arrière-plan, application fermée. */
export interface WatchPort {
  start(): Promise<void>;
  stop(): Promise<void>;
}

export interface Notices {
  /** Annonce ce que le téléphone vient d'apprendre. */
  announce(): Promise<void>;
  /** Le réveil en arrière-plan : demander au serveur, puis annoncer. */
  check(): Promise<void>;
  /** Règle le réveil selon les choix et l'autorisation d'Android. */
  watch(): Promise<void>;
  isAllowed(): Promise<boolean>;
  allow(): Promise<Permission>;
  /** La réponse à la proposition. */
  accept(): Promise<void>;
  decline(): Promise<void>;
  choose(kind: NoticeKind, isOn: boolean): Promise<void>;
}

export interface NoticeDeps {
  store: Store;
  port: NotificationPort;
  watcher: WatchPort;
  /** Demande au serveur ce que deviennent les rues, sans rien envoyer. */
  refresh(): Promise<void>;
  words(notice: Notice): { title: string; body: string };
}

/** Proposer après la première rue filmée des deux côtés, et une seule fois (E08-REQ-11). */
export const shouldOffer = ({ seen, held, sent }: State): boolean =>
  !seen.notifications && (sent.length > 0 || held.some((mission) => !nextTake(mission)));

const idOf = (kind: NoticeKind, reservationId: string) => `${reservationId}:${kind}`;

/** Les résultats que le téléphone connaît et qui ne sont pas encore passés. Une rue chez le serveur
 * dont le calcul n'est pas fini annonce que l'envoi est terminé. */
export function pendingNotices({ sent, notices }: State): Notice[] {
  const told = new Set(notices.told);
  return sent.flatMap(({ missionId, reservationId, name, state, rejection }) => {
    const kind: NoticeKind = state === "done" ? "ready" : state === "rejected" ? "rejected" : "sent";
    if (told.has(idOf(kind, reservationId))) return [];
    return [{ kind, missionId, reservationId, name, rejection }];
  });
}

export function createNotices({ store, port, watcher, refresh, words }: NoticeDeps): Notices {
  let queue = Promise.resolve();

  async function tell(): Promise<void> {
    // Tant que la proposition n'a pas de réponse, les nouvelles attendent.
    if (!store.get().seen.notifications) return;
    const pending = pendingNotices(store.get());
    if (pending.length === 0) return;
    const isAllowed = await port.isAllowed();
    for (const notice of pending) {
      const { kind, missionId, reservationId } = notice;
      const id = idOf(kind, reservationId);
      if (isAllowed && store.get().notices.choices[kind]) {
        await port.show({ id, ...words(notice), data: { kind, mission_id: missionId } });
      }
      // Coupé ou refusé, le résultat est passé quand même : il ne ressortira pas plus tard. Une rue
      // déjà prête n'a plus à dire que son envoi est fini.
      store.markTold(kind === "ready" ? [id, idOf("sent", reservationId)] : [id]);
    }
  }

  /** Une annonce à la fois : deux demandes rapprochées ne disent pas deux fois la même chose. Sur un
   * échec, le résultat reste à dire. */
  const announce = () => (queue = queue.then(tell).catch(() => {}));

  async function watch(): Promise<void> {
    const { seen, notices } = store.get();
    const isWanted =
      seen.notifications && Object.values(notices.choices).some(Boolean) && (await port.isAllowed());
    await (isWanted ? watcher.start() : watcher.stop());
  }

  const ask = () => port.request().catch((): Permission => "refused");

  return {
    announce,
    watch,
    isAllowed: () => port.isAllowed(),
    async check() {
      await refresh();
      await announce();
    },
    async allow() {
      const permission = await ask();
      store.markSeen("notifications");
      await watch();
      return permission;
    },
    async accept() {
      // La question d'Android d'abord : la réponse notée, les nouvelles partent aussitôt.
      await ask();
      store.markSeen("notifications");
      await watch();
    },
    async decline() {
      store.setNoticeChoices({ ready: false, rejected: false, sent: false });
      store.markSeen("notifications");
      await watch();
    },
    async choose(kind, isOn) {
      store.setNoticeChoices({ [kind]: isOn });
      if (isOn) await ask();
      // Choisir dans les réglages répond à la proposition.
      store.markSeen("notifications");
      await watch();
    },
  };
}

/** Ce qu'une notification porte, relu : `null` si ce n'est pas une des nôtres. */
export function parseNoticeData(data: unknown): NoticeData | null {
  if (typeof data !== "object" || data === null) return null;
  const { kind, mission_id } = data as Record<string, unknown>;
  if (kind !== "ready" && kind !== "rejected" && kind !== "sent") return null;
  return typeof mission_id === "string" ? { kind, mission_id } : null;
}

/** Ce qu'un toucher ouvre (E08-REQ-12) : la visite d'une rue prête, sinon son suivi, qui dit la
 * raison d'un refus. Pendant un tournage, rien ne bouge. `visit` : la rue à visiter sur la carte. */
export function openNotice(route: Route, { kind, mission_id }: NoticeData) {
  if (route.over?.name === "camera") return { route, visit: null };
  if (kind === "ready") return { route: showTab("map"), visit: mission_id };
  const tracking = openOver(showTab("missions"), { name: "tracking", missionId: mission_id });
  return { route: tracking, visit: null };
}

/** Les textes dont les notifications sont faites. */
export interface NoticeTexts {
  refusals: Record<string, string>;
  unknownRefusal: string;
  notices: {
    ready: { title: (name: string) => string; body: string };
    rejected: { title: (name: string) => string; freed: string };
    sent: { title: (name: string) => string; body: string };
  };
}

export function noticeWords({ kind, name, rejection }: Notice, t: NoticeTexts) {
  if (kind === "rejected") {
    const reason = t.refusals[rejection ?? ""] ?? t.unknownRefusal;
    return { title: t.notices.rejected.title(name), body: `${reason} ${t.notices.rejected.freed}` };
  }
  const { title, body } = t.notices[kind];
  return { title: title(name), body };
}
