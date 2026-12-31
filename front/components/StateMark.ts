import { el } from "../src/common/dom.ts";
import type { Status } from "../src/carte/model.ts";
import "./StateMark.css";

/** Le trait de rue en petit : la forme dit l'état, même sans la couleur. */
export function StateMark(status: Status): HTMLSpanElement {
  return el("span", { class: `state-mark state-mark--${status}`, "aria-hidden": "true" });
}
