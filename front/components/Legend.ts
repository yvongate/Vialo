import { el } from "../src/common/dom.ts";
import type { Status } from "../src/carte/model.ts";
import { StateMark } from "./StateMark.ts";
import "./Legend.css";

export function Legend(items: { status: Status; label: string }[]) {
  return el(
    "ul",
    { class: "legend" },
    ...items.map(({ status, label }) => el("li", {}, StateMark(status), label)),
  );
}
