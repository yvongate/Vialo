/** Ce que la carte montre, calculé à partir des missions : aucun accès à la page ici. */
import { activeScene, type Mission } from "../common/api.ts";
import type { Texts } from "../common/texts.ts";

/** `mine` : réservée par ce téléphone ; `taken` : réservée par quelqu'un d'autre. */
export type Status = "free" | "mine" | "taken" | "computing" | "done";

export function statusOf(mission: Mission, held: ReadonlySet<string>): Status {
  if (mission.state !== "reserved") return mission.state;
  return held.has(mission.id) ? "mine" : "taken";
}

/** La dernière vidéo d'une rue encore libre a été refusée. */
export const isRefused = (mission: Mission) =>
  mission.state === "free" && mission.last_rejection !== null;

/** Une case du compteur par rue : faite, en calcul, réservée, à filmer. */
const ORDER: Status[] = ["done", "computing", "mine", "taken", "free"];

export function countStreets(missions: Mission[], held: ReadonlySet<string>) {
  const cells = missions
    .map((mission) => statusOf(mission, held))
    .sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  return { done: cells.filter((status) => status === "done").length, total: cells.length, cells };
}

/** Distance en mètres, à plat : suffisant à l'échelle d'un quartier. */
function metres([lon1, lat1]: [number, number], [lon2, lat2]: [number, number]): number {
  const width = Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  return Math.hypot((lon2 - lon1) * width, lat2 - lat1) * 111_000;
}

/** Point à mi-longueur du tracé. */
export function middle(line: [number, number][]): [number, number] {
  const steps = line.slice(1).map((point, i) => metres(line[i], point));
  let left = steps.reduce((sum, step) => sum + step, 0) / 2;
  for (let i = 0; i < steps.length; i++) {
    if (left <= steps[i]) {
      const t = steps[i] ? left / steps[i] : 0;
      const [a, b] = [line[i], line[i + 1]];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    left -= steps[i];
  }
  return line[line.length - 1];
}

export function nearestFree(missions: Mission[], from: Mission): Mission | null {
  const origin = middle(from.line.coordinates);
  const distance = (mission: Mission) => metres(origin, middle(mission.line.coordinates));
  const free = missions.filter((mission) => mission.state === "free" && mission.id !== from.id);
  return free.sort((a, b) => distance(a) - distance(b))[0] ?? null;
}

/** Aller et retour à un mètre par seconde. */
export const walkMinutes = (length: number) => Math.max(1, Math.round((2 * length) / 60));

export function photoUrl(mission: Mission): string | null {
  const scene = activeScene(mission);
  return scene && `/api/scenes/${scene}/preview.jpg`;
}

export interface Action {
  kind: "reserve" | "film" | "abandon" | "close" | "show" | "visit" | "share";
  label: string;
  variant: "film" | "visit" | "primary" | "second" | "danger";
  /** La rue à montrer, pour `show`. */
  target?: string;
}

export interface Card {
  id: string;
  name: string;
  status: Status;
  statusLabel: string;
  refused: boolean;
  photo: string | null;
  length: string;
  author: string | null;
  walk: string | null;
  notice: { tone: "danger" | "neutral"; title: string; body: string } | null;
  text: string | null;
  actions: Action[];
}

export interface Context {
  missions: Mission[];
  held: ReadonlySet<string>;
  inApp: boolean;
  /** Faux quand l'adresse de la page ne vaut que pour cette machine (`localhost`). */
  canShare: boolean;
  /** Code de la dernière erreur envoyée par l'application pour cette rue. */
  failure: string | null;
  texts: Texts;
}

/** La fiche d'une rue. Hors de l'application, aucune action ne change une mission. */
export function card(mission: Mission, { missions, held, inApp, canShare, failure, texts }: Context): Card {
  const status = statusOf(mission, held);
  const refused = isRefused(mission);
  const result: Card = {
    id: mission.id,
    name: mission.name,
    status,
    statusLabel: status === "taken" && inApp ? texts.takenBySomeoneElse : texts.status[status],
    refused,
    photo: photoUrl(mission),
    length: `${Math.round(mission.length_m)} m`,
    author: mission.author,
    walk: status === "free" || status === "mine" ? texts.walk(walkMinutes(mission.length_m)) : null,
    notice: null,
    text: null,
    actions: [],
  };
  if (refused) {
    const { code, message } = mission.last_rejection!;
    result.notice = { tone: "danger", title: texts.refusedTitle, body: texts.refusals[code] ?? message };
  }
  if (status === "free") {
    result.text = inApp ? texts.freeInApp : texts.freeInBrowser;
    if (inApp) result.actions.push({ kind: "reserve", label: texts.reserve, variant: "film" });
  } else if (status === "mine") {
    result.text = texts.mineText;
    if (inApp) {
      result.actions.push(
        { kind: "film", label: texts.openMissions, variant: "film" },
        { kind: "abandon", label: texts.abandon, variant: "danger" },
      );
    }
  } else if (status === "taken") {
    result.text = texts.takenText;
  } else if (status === "computing") {
    const failed = mission.captures.some((capture) => capture.task_state === "failed");
    result.text = failed ? texts.interruptedText : texts.computingText;
    result.actions.push({ kind: "close", label: texts.backToMap, variant: "second" });
  } else if (activeScene(mission)) {
    result.actions.push({ kind: "visit", label: texts.visit, variant: "visit" });
    if (canShare) result.actions.push({ kind: "share", label: texts.share, variant: "second" });
  }
  if (failure === "mission_not_free") {
    result.notice = { tone: "neutral", title: texts.tooLateTitle, body: texts.tooLateBody };
    const other = nearestFree(missions, mission);
    result.text = other && texts.nearest(other.name, Math.round(other.length_m));
    result.actions = other
      ? [{ kind: "show", label: texts.see(other.name), variant: "primary", target: other.id }]
      : [];
  } else if (failure) {
    result.notice = { tone: "neutral", title: texts.failedTitle, body: texts.failedBody(mission.name) };
  }
  return result;
}
