import { qrModules, qrPath } from "../src/common/share.ts";
import "./QrCode.css";

/** La marge blanche que demande un lecteur, en carrés. */
const MARGIN = 4;

/** Un code QR, encre sur blanc dans les deux thèmes. `label` : son nom pour un lecteur d'écran. */
export function QrCode({ value, label }: { value: string; label: string }): SVGSVGElement {
  const modules = qrModules(value);
  const side = modules.length + 2 * MARGIN;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `${-MARGIN} ${-MARGIN} ${side} ${side}`);
  svg.setAttribute("class", "qr");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  svg.setAttribute("shape-rendering", "crispEdges");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", qrPath(modules));
  svg.append(path);
  return svg;
}
