import { el } from "../src/common/dom.ts";
import { Button } from "./Button.ts";
import { icon } from "./icons.ts";
import "./EmptyState.css";

export interface EmptyStateProps {
  title: string;
  body: string;
  action: string;
  isLoading?: boolean;
  onPress: () => void;
}

/** Rien à montrer : pourquoi, et une action. */
export function EmptyState({ title, body, action, isLoading, onPress }: EmptyStateProps) {
  return el(
    "section",
    { class: "empty", role: "alert" },
    icon("offline"),
    el("h2", { class: "empty__title" }, title),
    el("p", {}, body),
    Button({ label: action, variant: "second", isLoading, onPress }),
  );
}
