import { el } from "../src/common/dom.ts";
import { icon } from "./icons.ts";
import "./Sheet.css";

export interface SheetProps {
  title: string;
  closeLabel: string;
  onClose: () => void;
  photo?: { src: string; alt: string } | null;
  /** Sur un téléphone, la fiche monte jusque sous le bouton de fermeture. */
  isTall?: boolean;
  children: (Node | null)[];
}

/** La fiche : en bas de l'écran d'un téléphone, à gauche d'un écran large. */
export function Sheet({ title, closeLabel, onClose, photo, isTall, children }: SheetProps) {
  const close = el("button", { type: "button", class: "sheet__close", "aria-label": closeLabel }, icon("close"));
  close.addEventListener("click", onClose);
  const handle = el("div", { class: "sheet__handle", "aria-hidden": "true" });
  const heading = el("h2", { class: "sheet__title", id: "sheet-title", tabindex: "-1" }, title);

  let figure: HTMLImageElement | null = null;
  if (photo) {
    // Cachée tant qu'elle n'est pas arrivée : sans photo, ni cadre ni vide.
    const image = el("img", { class: "sheet__photo", alt: photo.alt });
    image.hidden = true;
    image.addEventListener("load", () => (image.hidden = false));
    image.addEventListener("error", () => image.remove());
    image.src = photo.src;
    figure = image;
  }

  // Tirer la poignée vers le bas ferme la fiche.
  let start = 0;
  handle.addEventListener("pointerdown", (event) => {
    start = event.clientY;
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointerup", (event) => {
    if (event.clientY - start > 40) onClose();
  });

  return el(
    "section",
    { class: isTall ? "sheet sheet--tall" : "sheet", "aria-labelledby": "sheet-title" },
    close,
    el("div", { class: "sheet__body" }, handle, figure, heading, ...children),
  );
}
