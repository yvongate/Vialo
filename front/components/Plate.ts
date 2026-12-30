import { el } from "../src/common/dom.ts";
import "./Plate.css";

/** La plaque de rue : elle nomme la rue dans la visite (DESIGN.md). */
export function Plate(name = ""): HTMLParagraphElement {
  return el("p", { class: "plate" }, name);
}
