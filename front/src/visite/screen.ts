/** L'interface autour de la scène : chargement, marche, regard tout autour et rue qui ne s'ouvre pas. */
import { Button } from "../../components/Button.ts";
import { CrossingArrow } from "../../components/CrossingArrow.ts";
import { icon } from "../../components/icons.ts";
import { Plate } from "../../components/Plate.ts";
import { Trace } from "../../components/Trace.ts";
import "../../styles/base.css";
import { el } from "../common/dom.ts";
import type { Texts } from "../common/texts.ts";
import { type Arrow, sideOf } from "./crossing.ts";
import type { Failure } from "./load.ts";
import type { StreetStatus } from "./street.ts";
import "./visite.css";

export interface ScreenProps {
  texts: Texts;
  /** `null` : pas de carte à retrouver (page rangée dans un seul fichier). */
  onMap: (() => void) | null;
  onRetry: () => void;
  /** La flèche d'un carrefour est touchée. */
  onCross: (arrow: Arrow) => void;
  /** « Reprendre la marche », après avoir regardé tout autour. */
  onResume: () => void;
  /** Le plein écran est inutile dans l'application, et absent sur iPhone. */
  canFullscreen: boolean;
}

export function Screen(
  root: HTMLElement,
  { texts, onMap, onRetry, onCross, onResume, canFullscreen }: ScreenProps,
) {
  let street: string | null = null;

  const toMap = onMap && Button({ label: texts.backToMap, variant: "second", icon: "back", layout: "icon", onPress: onMap });
  const plate = Plate();
  // La pastille : « Scène privée », puis qui a filmé la rue (E06-REQ-07).
  const secret = el("span", { class: "visit-private__secret" }, icon("lock"), texts.privateScene);
  const signature = el("span", { class: "visit-private__author" });
  const privacy = el("p", { class: "visit-private" }, secret, signature);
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
  const turn = Button({ label: texts.turnAround, variant: "second", icon: "turn", layout: "stacked" });
  const backward = Button({ label: texts.backward, variant: "second", icon: "down", layout: "stacked" });
  const forward = Button({ label: texts.forward, variant: "primary", icon: "up", layout: "stacked" });
  const steps = el("div", { class: "visit-steps" }, backward, forward);
  const crossing = el("div", { class: "visit-crossing" });
  const track = el("div", { class: "visit-track" }, trace.element, slider);
  // Là où un tour complet a été filmé, cet encart prend la place des commandes (E07-REQ-04).
  const lookTitle = el("h2");
  const lookBody = el("p");
  const seen = el("span");
  const resume = Button({ label: texts.resumeWalk, variant: "primary" });
  // Il apparaît sous le doigt qui maintient « Avancer » : seul un appui commencé sur lui compte.
  let isResumePressed = false;
  resume.addEventListener("pointerdown", () => (isResumePressed = true));
  resume.addEventListener("click", (event) => {
    // `detail` vaut 0 quand le bouton est activé au clavier.
    if (event.detail && !isResumePressed) return;
    isLookClosed = true;
    showLook(false);
    onResume();
  });
  const look = el(
    "div",
    { class: "visit-look" },
    el("div", { role: "status" }, lookTitle, lookBody),
    el("div", { class: "visit-look__seen", "aria-hidden": "true" }, seen),
    resume,
  );
  look.hidden = true;
  const panel = el(
    "nav",
    { class: "visit-panel", "aria-label": texts.move },
    crossing,
    track,
    steps,
    look,
  );
  panel.hidden = true;
  // Un appui long fait marcher : il ne doit pas ouvrir le menu du navigateur.
  panel.addEventListener("contextmenu", (event) => event.preventDefault());

  root.replaceChildren(top, loading, panel);

  let isLookClosed = false; // jusqu'à ce que l'on quitte l'endroit
  /** Montre l'encart à la place des commandes, ou l'inverse, sans perdre le clavier. */
  function showLook(isShown: boolean): void {
    if (isShown !== look.hidden) return;
    isResumePressed = false;
    const hadFocus = (isShown ? [track, steps] : [look]).some((part) => part.contains(document.activeElement));
    look.hidden = !isShown;
    track.hidden = steps.hidden = isShown;
    // Le texte est posé à l'apparition, pour être annoncé.
    lookTitle.textContent = isShown ? texts.lookAroundTitle : "";
    lookBody.textContent = isShown ? texts.lookAroundBody : "";
    if (hadFocus) (isShown ? resume : forward.disabled ? backward : forward).focus();
  }

  let hasTurn = false;
  let shownPiece: StreetStatus = null;
  let shownArrows = "";
  const pieceTexts = {
    loading: texts.loadingPiece,
    failed: texts.pieceFailed,
    turning: texts.turning,
    turnFailed: texts.turnFailed,
  };
  return {
    slider,
    forward,
    backward,
    fullscreen,
    turn,
    /** `isAtTurn` : un tour complet a été filmé ici. `seenShare` : la part du tour déjà vue, de 0
     * à 1. Rend `true` tant que l'encart du regard tout autour est montré. */
    setLookAround(isAtTurn: boolean, seenShare: number): boolean {
      if (!isAtTurn) isLookClosed = false;
      showLook(isAtTurn && !isLookClosed);
      const width = `${Math.round(Math.min(seenShare, 1) * 100)}%`;
      if (seen.style.width !== width) seen.style.width = width;
      return !look.hidden;
    },
    /** Hauteur cachée par les commandes, en bas de l'image. */
    panelHeight: () => panel.offsetHeight,

    setStreet(name: string, author: string | null): void {
      street = name;
      signature.textContent = author ? texts.by(author) : "";
      plate.textContent = loadingPlate.textContent = name;
      loadingPlate.hidden = false;
    },

    setLoading(value: number): void {
      comma.data = ", ";
      percent.textContent = `${value} %`;
      loadingTrace.fill(value / 100);
    },

    /** `canTurn` : le retour existe, le demi-tour est proposé. */
    showVisit(isPrivate: boolean, canTurn: boolean): void {
      hasTurn = canTurn;
      if (canTurn) steps.prepend(turn);
      loading.remove();
      plate.hidden = street === null;
      secret.hidden = !isPrivate;
      privacy.hidden = !isPrivate && !signature.textContent;
      fullscreen.hidden = !canFullscreen;
      panel.hidden = false;
    },

    /** La scène à montrer (la suite, ou l'autre sens) n'est pas encore là. */
    setPiece(status: StreetStatus): void {
      if (status === shownPiece) return;
      shownPiece = status;
      piece.hidden = status === null;
      piece.textContent = status === null ? "" : pieceTexts[status];
      turn.disabled = status === "turning";
    },

    /** Les flèches du bout où l'on est, posées au-dessus des commandes. `isBehind` : ces rues
     * partent dans le dos, et la flèche du prochain pas reste en dessous. */
    setCrossing(arrows: Arrow[], isBehind = false): void {
      const key = arrows.map(({ neighbor, turn }) => `${neighbor.mission_id} ${turn}`).join();
      if (key === shownArrows) return;
      shownArrows = key;
      crossing.classList.toggle("visit-crossing--behind", isBehind);
      const buttons = arrows.map((arrow) => {
        const { name } = arrow.neighbor;
        const button = CrossingArrow({
          name,
          turn: arrow.turn,
          label: texts.crossing(name, sideOf(arrow.turn)),
          onPress: () => {
            // La rue voisine arrive : un seul toucher suffit.
            for (const other of buttons) other.disabled = true;
            button.setAttribute("aria-busy", "true");
            onCross(arrow);
          },
        });
        return button;
      });
      crossing.replaceChildren(...buttons);
    },

    /** `progress` : de 0, au départ, à 1, à l'arrivée. `isBack` : la marche va de B à A, mais le
     * trait garde A à gauche. */
    setWalk(progress: number, isBack: boolean): void {
      trace.fill(progress, isBack);
      slider.value = String(isBack ? 1 - progress : progress);
      // Pendant le demi-tour, on ne marche pas.
      const isTurning = shownPiece === "turning";
      backward.disabled = isTurning || progress <= 0;
      forward.disabled = isTurning || progress >= 1;
      const ahead = hasTurn ? texts.forwardTo(isBack ? "A" : "B") : texts.forward;
      const label = progress >= 1 ? texts.streetEnd : ahead;
      const shown = forward.lastElementChild!;
      if (shown.textContent !== label) shown.textContent = label;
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
