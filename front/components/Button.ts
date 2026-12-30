import { el } from "../src/common/dom.ts";
import "./Button.css";

/** `film` : orange, réserver et filmer. `primary` : encre. `second` : contour. `danger` : texte. */
export interface ButtonProps {
  label: string;
  variant: "film" | "primary" | "second" | "danger";
  isLoading?: boolean;
  isDisabled?: boolean;
  onPress: () => void;
}

export function Button({ label, variant, isLoading, isDisabled, onPress }: ButtonProps) {
  const button = el("button", { type: "button", class: `button button--${variant}` }, label);
  button.disabled = Boolean(isLoading || isDisabled);
  if (isLoading) button.setAttribute("aria-busy", "true");
  button.addEventListener("click", onPress);
  return button;
}
