import { el } from "../src/common/dom.ts";
import { Plate } from "./Plate.ts";
import "./CrossingArrow.css";

export interface CrossingArrowProps {
  /** La rue où mène la flèche, écrite sur sa plaque. */
  name: string;
  /** Son côté, en degrés : 0 tout droit, 90 à droite, -90 à gauche. */
  turn: number;
  /** Le nom du bouton : la rue et son côté. */
  label: string;
  onPress: () => void;
}

/** La flèche au sol d'un carrefour : un chevron blanc couché, bord sombre, et la plaque de la rue
 * (DESIGN.md). */
export function CrossingArrow({ name, turn, label, onPress }: CrossingArrowProps): HTMLButtonElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "-50 -30 100 60");
  svg.setAttribute("aria-hidden", "true");
  const chevron = document.createElementNS(svg.namespaceURI, "path");
  chevron.setAttribute("d", "M0-32L36 4V30L0-6L-36 30V4Z");
  // Tourné vers la rue, puis écrasé en hauteur : posé au sol.
  chevron.setAttribute("transform", `scale(1 0.66) rotate(${turn})`);
  svg.append(chevron);
  const button = el("button", { type: "button", class: "crossing-arrow", "aria-label": label });
  button.append(svg, Plate(name, "small"));
  button.addEventListener("click", onPress);
  return button;
}
