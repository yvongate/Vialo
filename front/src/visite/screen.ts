/** L'interface autour de la scène : chargement, marche et rue qui ne s'ouvre pas. */
import { Button } from "../../components/Button.ts";
import { icon } from "../../components/icons.ts";
import { Plate } from "../../components/Plate.ts";
import { Trace } from "../../components/Trace.ts";
import "../../styles/base.css";
import { el } from "../common/dom.ts";
import type { Texts } from "../common/texts.ts";
import type { PieceStatus } from "./chain.ts";
import type { Failure } from "./load.ts";
import "./visite.css";

export interface ScreenProps {
  texts: Texts;
  /** `null` : pas de carte à retrouver (page rangée dans un seul fichier). */
  onMap: (() => void) | null;
  onRetry: () => void;
  /** Le plein écran est inutile dans l'application, et absent sur iPhone. */
  canFullscreen: boolean;
}

export function Screen(root: HTMLElement, { texts, onMap, onRetry, canFullscreen }: ScreenProps) {
  let street: string | null = null;

  const toMap = onMap && Button({ label: texts.backToMap, variant: "second", icon: "back", layout: "icon", onPress: onMap });
  const plate = Plate();
  const privacy = el("p", { class: "visit-private" }, icon("lock"), texts.privateScene);
  const fullscreen = Button({ label: texts.fullscreen, variant: "second", icon: "fullscreen", layout: "icon" });
  const piece = el("p", { class: "visit-piece", role: "status" });
  plate.hidden = privacy.hidden = fullscreen.hidden = piece.hidden = true;
  const top = el(
    "header",
    { class: "visit-top" },
    toMap,
    el("div", { class: "visit-name" }, plate, privacy, piece),
    fullscreen,
  );

  const loadingPlate = Plate();
  loadingPlate.hidden = true;
  const loadingTrace = Trace();
  const comma = document.createTextNode("");
  const percent = el("strong");
  const status = el("p", { class: "cover__status", role: "status" }, texts.loadingScene, comma, percent);
  const loading = el(
    "section",
    { class: "cover" },
    el("div", { class: "cover__middle" }, loadingPlate, loadingTrace.element, status),
    onMap && Button({ label: texts.cancel, variant: "second", onPress: onMap }),
  );

  const trace = Trace();
  const slider = el("input", {
    type: "range",
    min: "0",
    max: "1",
    step: "0.001",
    value: "0",
    "aria-label": texts.position,
  });
  const backward = Button({ label: texts.backward, variant: "second", icon: "down", layout: "stacked" });
  const forward = Button({ label: texts.forward, variant: "primary", icon: "up", layout: "stacked" });
  const panel = el(
    "nav",
    { class: "visit-panel", "aria-label": texts.move },
    el("div", { class: "visit-track" }, trace.element, slider),
    el("div", { class: "visit-steps" }, backward, forward),
  );
  panel.hidden = true;
  // Un appui long fait marcher : il ne doit pas ouvrir le menu du navigateur.
  panel.addEventListener("contextmenu", (event) => event.preventDefault());

  root.replaceChildren(top, loading, panel);

  let shownEnd = false;
  let shownPiece: PieceStatus = null;
  return {
    slider,
    forward,
    backward,
    fullscreen,
    /** Hauteur cachée par les commandes, en bas de l'image. */
    panelHeight: () => panel.offsetHeight,

    setStreet(name: string): void {
      street = name;
      plate.textContent = loadingPlate.textContent = name;
      loadingPlate.hidden = false;
    },

    setLoading(value: number): void {
      comma.data = ", ";
      percent.textContent = `${value} %`;
      loadingTrace.fill(value / 100);
    },

    showVisit(isPrivate: boolean): void {
      loading.remove();
      plate.hidden = street === null;
      privacy.hidden = !isPrivate;
      fullscreen.hidden = !canFullscreen;
      panel.hidden = false;
    },

    /** La scène suivante (ou précédente) n'est pas encore là. */
    setPiece(status: PieceStatus): void {
      if (status === shownPiece) return;
      shownPiece = status;
      piece.hidden = status === null;
      piece.textContent = status === "loading" ? texts.loadingPiece : status === "failed" ? texts.pieceFailed : "";
    },

    /** `progress` : de 0, au point A, à 1, au point B. */
    setWalk(progress: number): void {
      trace.fill(progress);
      slider.value = String(progress);
      backward.disabled = progress <= 0;
      forward.disabled = progress >= 1;
      if (shownEnd === forward.disabled) return;
      shownEnd = forward.disabled;
      forward.lastElementChild!.textContent = shownEnd ? texts.streetEnd : texts.forward;
    },

    showFailure(failure: Failure): void {
      const actions = [
        onMap && Button({ label: texts.backToMap, variant: "primary", onPress: onMap }),
        Button({ label: texts.retry, variant: "second", onPress: onRetry }),
      ];
      root.replaceChildren(
        el(
          "section",
          { class: "cover cover--failure", role: "alert" },
          Trace({ isBroken: true }).element,
          el(
            "div",
            { class: "cover__text" },
            el("h1", {}, texts.failureTitle),
            el("p", {}, texts.failures[failure](street)),
          ),
          el("div", { class: "cover__actions" }, ...actions),
        ),
      );
    },
  };
}
