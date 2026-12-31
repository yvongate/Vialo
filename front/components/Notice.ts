import { el } from "../src/common/dom.ts";
import { icon, type IconName } from "./icons.ts";
import "./Notice.css";

export interface NoticeProps {
  /** `info` : une chose à savoir, qui n'est pas annoncée comme une alerte. */
  tone: "danger" | "neutral" | "info";
  icon?: IconName;
  title: string;
  body: string;
}

/** Encart : ce qui s'est passé, et pourquoi. */
export function Notice({ tone, icon: name = "alert", title, body }: NoticeProps) {
  const attributes: Record<string, string> = { class: `notice notice--${tone}` };
  if (tone !== "info") attributes.role = "alert";
  return el(
    "div",
    attributes,
    icon(name),
    el("div", {}, el("p", { class: "notice__title" }, title), el("p", {}, body)),
  );
}
