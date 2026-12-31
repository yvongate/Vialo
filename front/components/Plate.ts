import { el } from "../src/common/dom.ts";
import "./Plate.css";

/** La plaque de rue : elle nomme la rue dans la visite et aux carrefours (DESIGN.md). `small` :
 * au carrefour, dans un bouton (une `span`, seule permise là). */
export function Plate(name = "", size?: "small"): HTMLElement {
  return el(size ? "span" : "p", { class: size ? "plate plate--small" : "plate" }, name);
}
