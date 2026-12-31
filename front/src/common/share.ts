/** Le partage d'une rue faite (E08-REQ-14 et 15) : son adresse, son code QR et sa copie.
 * Rien d'autre que l'adresse ne part : aucune image de la rue.
 */
import qrcode from "qrcode-generator";

import { visitUrl } from "./pages.ts";

/** Les noms d'une machine pour elle-même : personne d'autre ne peut ouvrir une telle adresse. */
const OWN_MACHINE = /^(?:(?:.*\.)?localhost\.?|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\])$/i;

export const isShareable = (hostname: string) => !OWN_MACHINE.test(hostname);

/** L'adresse donnée à l'autre personne : sa langue et son thème restent les siens. */
export const shareUrl = (origin: string, missionId: string) => origin + visitUrl(missionId, "");

/** Les carrés du code, ligne par ligne : `true` pour un carré sombre. */
export function qrModules(text: string): boolean[][] {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  return Array.from({ length: size }, (_, row) =>
    Array.from({ length: size }, (_, column) => code.isDark(row, column)),
  );
}

/** Le tracé SVG des carrés sombres, un carré valant une unité. */
export const qrPath = (modules: boolean[][]) =>
  modules
    .flatMap((line, row) => line.map((isDark, column) => (isDark ? `M${column} ${row}h1v1h-1z` : "")))
    .join("");

/** La page est servie en HTTP, où `navigator.clipboard` n'existe pas : c'est l'ancienne commande,
 * sur le lien affiché. S'il refuse, le lien reste sélectionné, à copier à la main.
 */
export function copyText(text: string, shown: Node, page: Document): boolean {
  const selection = page.getSelection();
  selection?.selectAllChildren(shown);
  const put = (event: ClipboardEvent) => {
    event.clipboardData?.setData("text/plain", text);
    event.preventDefault();
  };
  page.addEventListener("copy", put);
  const isCopied = page.execCommand("copy");
  page.removeEventListener("copy", put);
  if (isCopied) selection?.removeAllRanges();
  return isCopied;
}
