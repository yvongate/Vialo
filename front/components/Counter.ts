import { el } from "../src/common/dom.ts";
import type { Status } from "../src/carte/model.ts";
import "./Counter.css";

export interface CounterProps {
  title: string;
  /** Absent pendant le chargement. */
  count?: { done: number; label: string; cells: Status[] };
  note?: string | null;
}

/** Le compteur du quartier : le nombre de rues faites et une case par rue. */
export function Counter({ title, count, note }: CounterProps) {
  return el(
    "section",
    { class: "counter" },
    el(
      "div",
      { class: "counter__line" },
      el("h1", { class: "counter__title" }, title),
      count
        ? el("p", { class: "counter__count" }, el("strong", {}, String(count.done)), ` ${count.label}`)
        : null,
    ),
    count
      ? el(
          "div",
          { class: "counter__cells", "aria-hidden": "true" },
          ...count.cells.map((status) => el("span", { class: `counter__cell counter__cell--${status}` })),
        )
      : null,
    note ? el("p", { class: "counter__note", role: "status" }, note) : null,
  );
}
