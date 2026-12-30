import { el } from "../src/common/dom.ts";
import { icon, type IconName } from "./icons.ts";
import "./Button.css";

/** `film` : orange, réserver et filmer. `visit` : vert. `primary` : encre. `second` : contour.
 * `danger` : texte. */
export interface ButtonProps {
  label: string;
  variant: "film" | "visit" | "primary" | "second" | "danger";
  icon?: IconName;
  /** `stacked` : l'icône au-dessus du mot. `icon` : l'icône seule, le mot étant son nom. */
  layout?: "stacked" | "icon";
  isLoading?: boolean;
  isDisabled?: boolean;
  onPress?: () => void;
}

export function Button({ label, variant, icon: name, layout, isLoading, isDisabled, onPress }: ButtonProps) {
  const classes = `button button--${variant}${layout ? ` button--${layout}` : ""}`;
  const button = el("button", { type: "button", class: classes });
  if (name) button.append(icon(name));
  if (layout === "icon") button.setAttribute("aria-label", label);
  else button.append(name ? el("span", {}, label) : label);
  button.disabled = Boolean(isLoading || isDisabled);
  if (isLoading) button.setAttribute("aria-busy", "true");
  if (onPress) button.addEventListener("click", onPress);
  return button;
}
