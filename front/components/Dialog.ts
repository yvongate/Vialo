import { el } from "../src/common/dom.ts";
import { Button, type ButtonProps } from "./Button.ts";
import "./Dialog.css";

export interface DialogProps {
  title: string;
  body: string;
  /** La première est l'action pleine, celle qui ne perd rien. */
  actions: Pick<ButtonProps, "label" | "variant" | "onPress">[];
}

/** Décision à confirmer. `<dialog>` retient le focus et se ferme avec Échap. */
export function Dialog({ title, body, actions }: DialogProps): HTMLDialogElement {
  const dialog = el("dialog", { class: "dialog", "aria-labelledby": "dialog-title" });
  dialog.append(
    el("h2", { class: "dialog__title", id: "dialog-title" }, title),
    el("p", {}, body),
    ...actions.map(({ onPress, ...action }) =>
      Button({
        ...action,
        onPress: () => {
          dialog.close();
          onPress?.();
        },
      }),
    ),
  );
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
