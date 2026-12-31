/** La page de la carte, la même dans un navigateur et dans l'application (`/`). */
import { Counter } from "../../components/Counter.ts";
import { Dialog } from "../../components/Dialog.ts";
import { EmptyState } from "../../components/EmptyState.ts";
import { Legend } from "../../components/Legend.ts";
import { Button } from "../../components/Button.ts";
import { Notice } from "../../components/Notice.ts";
import { QrCode } from "../../components/QrCode.ts";
import { Sheet } from "../../components/Sheet.ts";
import { StateMark } from "../../components/StateMark.ts";
import "../../styles/base.css";
import { fetchMissions, type Mission } from "../common/api.ts";
import { type AppMessage, connectApp, type Host } from "../common/app.ts";
import { el } from "../common/dom.ts";
import { visitUrl } from "../common/pages.ts";
import { applyPreferences } from "../common/preferences.ts";
import { copyText, isShareable, shareUrl } from "../common/share.ts";
import { TEXTS } from "../common/texts.ts";
import "./carte.css";
import { StreetMap } from "./map.ts";
import { type Action, card, type Card, countStreets, isRefused, statusOf } from "./model.ts";

const REFRESH_MS = 15_000; // une rue en calcul passe au vert toute seule
const ANSWER_MS = 15_000; // au-delà, le bouton redevient utilisable

let missions: Mission[] | null = null;
let unreachable = false;
let loading = false;
let held: ReadonlySet<string> = new Set();
let selected: string | null = location.hash.slice(1) || null;
let failure: { id: string; code: string } | null = null;
let pending: { id: string; kind: "reserve" | "abandon" } | null = null;
let pendingTimer = 0;
let requests = 0;
/** La fiche a ajouté une entrée à l'historique : la fermer revient en arrière. L'entrée le dit
 * elle-même, pour le retenir après une visite. */
let pushed = history.state?.sheet === true;
/** Le partage recouvre la fiche : une entrée de l'historique, que le retour referme. */
let sharing = history.state?.share === true;
const canShare = isShareable(location.hostname);

const lang = applyPreferences(() => map.restyle());
const texts = TEXTS[lang];
document.title = texts.pageTitle;

const app = connectApp(window as unknown as Host, receive);

const region = (name: string) => document.querySelector<HTMLElement>(`[data-region="${name}"]`)!;
const map = new StreetMap(document.getElementById("map")!, texts.mapLabel, {
  onSelect: select,
  onBackground: close,
  refusedLabel: (name) => `${name}, ${texts.refusedMark}`,
});

/** Ne refait une zone que si ce qu'elle montre a changé : le focus et la photo restent en place. */
const shown = new Map<string, string>();
function paint(name: string, model: unknown, build: () => Node | null): boolean {
  const key = JSON.stringify(model);
  if (shown.get(name) === key) return false;
  shown.set(name, key);
  const node = build();
  region(name).replaceChildren(...(node ? [node] : []));
  return true;
}

function render(): void {
  const list = missions ?? [];
  const current = list.find((mission) => mission.id === selected) ?? null;
  document.body.classList.toggle("has-sheet", current !== null);
  const noStreet = missions !== null && list.length === 0;
  const blocked = (missions === null && unreachable) || noStreet;

  const count = missions && countStreets(list, held);
  const counter = {
    title: texts.district,
    count: count ? { done: count.done, label: texts.done(count.done, count.total), cells: count.cells } : undefined,
    note: missions === null ? (unreachable ? null : texts.loading) : unreachable ? texts.stale : null,
  };
  paint("counter", counter, () => Counter(counter));

  paint("legend", count !== null && !blocked, () =>
    count && !blocked
      ? Legend([
          { status: "free", label: texts.status.free },
          { status: "taken", label: texts.status.taken },
          { status: "computing", label: texts.status.computing },
          { status: "done", label: texts.status.done },
        ])
      : null,
  );

  paint("empty", [blocked, noStreet, loading], () =>
    blocked
      ? EmptyState({
          title: noStreet ? texts.emptyTitle : texts.unreachableTitle,
          body: noStreet ? texts.emptyBody : texts.unreachableBody(location.host),
          action: texts.retry,
          isLoading: loading,
          onPress: load,
        })
      : null,
  );

  paint("streets", list.map((m) => [m.id, statusOf(m, held), isRefused(m)]), () =>
    el(
      "ul",
      {},
      ...list.map((mission) => {
        const refused = isRefused(mission) ? `, ${texts.refusedMark}` : "";
        const status = texts.status[statusOf(mission, held)];
        const link = el("a", { href: `#${mission.id}` }, `${mission.name}, ${status.toLowerCase()}${refused}`);
        link.addEventListener("click", (event) => {
          event.preventDefault();
          select(mission.id);
        });
        return el("li", {}, link);
      }),
    ),
  );

  renderSheet(current, list);
  map.update(
    list.map((mission) => ({ mission, status: statusOf(mission, held), refused: isRefused(mission) })),
    current?.id ?? null,
  );
}

let opened: string | null = null;
function renderSheet(mission: Mission | null, list: Mission[]): void {
  const view: Card | null =
    mission &&
    card(mission, {
      missions: list,
      held,
      inApp: app !== null,
      canShare,
      failure: failure?.id === mission.id ? failure.code : null,
      texts,
    });
  const busy = pending && pending.id === view?.id ? pending.kind : null;
  const focused = (document.activeElement as HTMLElement | null)?.closest('[data-region="sheet"]');
  const link =
    view && sharing && view.actions.some((action) => action.kind === "share")
      ? shareUrl(location.origin, view.id)
      : null;
  const build = () => view && (link ? shareSheet(view, link) : sheet(view, busy));
  if (!paint("sheet", [view, busy, link], build)) return;
  // Le partage d'une rue est une autre fiche que la sienne.
  const key = view && `${view.id} ${link ?? ""}`;
  const isNew = key !== null && key !== opened;
  opened = key;
  // Une nouvelle fiche est annoncée ; une fiche mise à jour ne perd pas le focus.
  if (view && (isNew || focused)) region("sheet").querySelector<HTMLElement>(".sheet__title")?.focus();
}

function sheet(view: Card, busy: "reserve" | "abandon" | null): Node {
  // Une rue filmée : « 145 m, filmée par aminata.k » (E06-REQ-07).
  const facts = view.author
    ? el("p", { class: "facts" }, el("span", {}, `${view.length}, ${texts.filmedBy} `, el("strong", {}, view.author)))
    : el("p", { class: "facts" }, el("strong", {}, view.length), view.walk && el("span", {}, view.walk));
  const actions = view.actions.map((action) => {
    const isLoading = busy !== null && action.kind === busy;
    const waiting = { reserve: texts.reserving, abandon: texts.abandoning };
    return Button({
      label: isLoading ? waiting[busy] : action.label,
      variant: action.variant,
      isLoading,
      isDisabled: busy !== null,
      onPress: () => act(view, action),
    });
  });
  return Sheet({
    title: view.name,
    closeLabel: texts.close,
    onClose: close,
    photo: view.photo ? { src: view.photo, alt: texts.photo(view.name) } : null,
    children: [
      el("p", { class: "state" }, StateMark(view.status), view.statusLabel),
      facts,
      view.notice && Notice(view.notice),
      view.text ? el("p", { class: "hint" }, view.text) : null,
      actions.length ? el("div", { class: "actions" }, ...actions) : null,
    ],
  });
}

function shareSheet(view: Card, url: string): Node {
  const link = el("a", { class: "share-link", href: url }, url);
  const status = el("p", { class: "share-status", role: "status" });
  const copy = Button({
    label: texts.copyLink,
    variant: "primary",
    onPress: () => (status.textContent = copyText(url, link, document) ? texts.copied : texts.copyFailed),
  });
  return Sheet({
    title: texts.shareTitle(view.name),
    closeLabel: texts.closeShare,
    onClose: close,
    isTall: true,
    children: [
      el("p", { class: "hint" }, texts.shareText),
      QrCode({ value: url, label: texts.qrLabel(view.name) }),
      link,
      Notice({ tone: "info", icon: "lock", title: texts.shareNoticeTitle, body: texts.shareNoticeBody }),
      el("div", { class: "actions" }, status, copy),
    ],
  });
}

function share(): void {
  history.pushState({ ...history.state, share: true }, "");
  sharing = true;
  render();
}

/** La page ne réserve rien elle-même : elle le demande à l'application. */
function act(view: Card, { kind, target }: Action): void {
  if (kind === "close") close();
  else if (kind === "show") select(target!);
  else if (kind === "visit") location.assign(visitUrl(view.id, location.search));
  else if (kind === "share") share();
  else if (kind === "film") app?.send({ type: "film", mission_id: view.id });
  else if (kind === "reserve") ask("reserve", view.id);
  else {
    Dialog({
      title: texts.confirmTitle(view.name),
      body: texts.confirmBody,
      actions: [
        { label: texts.keep, variant: "primary", onPress: () => {} },
        { label: texts.confirmAbandon, variant: "danger", onPress: () => ask("abandon", view.id) },
      ],
    });
  }
}

function ask(kind: "reserve" | "abandon", id: string): void {
  failure = null;
  pending = { id, kind };
  clearTimeout(pendingTimer);
  pendingTimer = window.setTimeout(() => {
    pending = null;
    failure = { id, code: "no_answer" };
    render();
  }, ANSWER_MS);
  app?.send({ type: kind, mission_id: id });
  render();
}

function settle(): void {
  pending = null;
  clearTimeout(pendingTimer);
}

async function receive(message: AppMessage): Promise<void> {
  if (message.type === "error") {
    settle();
    // L'application ouvre le compte : rien n'a échoué.
    if (message.code === "session_required") return render();
    failure = { id: message.mission_id, code: message.code };
    select(message.mission_id);
    await load();
    return;
  }
  const mine = new Set(message.mission_ids);
  // Les états d'abord, la liste ensuite : une rue abandonnée ne passe pas par « prise ».
  await load(false);
  held = mine;
  if (pending && mine.has(pending.id) === (pending.kind === "reserve")) {
    failure = null;
    settle();
  }
  render();
}

async function load(redraw = true): Promise<void> {
  const request = ++requests;
  loading = true;
  if (redraw) render();
  const answer = await fetchMissions().catch((error: unknown) => {
    console.warn(error);
    return null;
  });
  // Une demande plus récente est partie : sa réponse seule compte.
  if (request !== requests) return;
  missions = answer ?? missions;
  unreachable = answer === null;
  loading = false;
  if (redraw) render();
}

function select(id: string): void {
  // Toucher la carte derrière le partage le referme, sans changer de rue.
  if (sharing) return history.back();
  if (failure?.id !== id) failure = null;
  if (selected === null) {
    history.pushState({ sheet: true }, "", `#${id}`);
    pushed = true;
  } else {
    history.replaceState(history.state, "", `#${id}`);
  }
  selected = id;
  render();
}

function close(): void {
  if (sharing) return history.back(); // `popstate` revient à la fiche
  if (selected === null) return;
  if (pushed) return history.back(); // `popstate` ferme la fiche
  history.replaceState(null, "", location.pathname + location.search);
  selected = null;
  failure = null;
  render();
}

addEventListener("popstate", () => {
  selected = location.hash.slice(1) || null;
  pushed = history.state?.sheet === true;
  sharing = history.state?.share === true;
  failure = null;
  render();
});
addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !document.querySelector("dialog[open]")) close();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) load();
});
// Retour d'une visite, page gardée en mémoire : les rues ont pu changer entre-temps.
addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  app?.send({ type: "ready" });
  load();
});
setInterval(() => {
  if (!document.hidden) load();
}, REFRESH_MS);

region("streets").setAttribute("aria-label", texts.streetsList);
load();
app?.send({ type: "ready" });
