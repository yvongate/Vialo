import { el } from "../src/common/dom.ts";
import { icon } from "./icons.ts";
import "./Notice.css";

export interface NoticeProps {
  tone: "danger" | "neutral";
  title: string;
  body: string;
}

/** Encart : ce qui s'est passé, et pourquoi. */
export function Notice({ tone, title, body }: NoticeProps) {
  return el(
    "div",
    { class: `notice notice--${tone}`, role: "alert" },
    icon("alert"),
    el("div", {}, el("p", { class: "notice__title" }, title), el("p", {}, body)),
  );
}
