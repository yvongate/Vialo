import "./Trace.css";

export interface TraceProps {
  /** Une brèche au milieu : la rue ne s'ouvre pas. */
  isBroken?: boolean;
}

const WHOLE = ["M16 30C70 16 120 16 170 24S270 14 324 28"];
const BROKEN = ["M16 38C60 32 100 14 142 13", "M198 14C240 17 290 16 324 33"];
const ENDS: [string, number, number][] = [["A", 16, 30], ["B", 324, 28]];

function shape<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string>) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

/** Le trait de rue, de A à B : un rail gris, et la partie faite en couleur (DESIGN.md). A reste à
 * gauche et B à droite dans les deux sens de la marche. */
export function Trace({ isBroken = false }: TraceProps = {}) {
  const element = shape("svg", { viewBox: "0 0 340 48", class: "trace", "aria-hidden": "true" });
  const rails = isBroken ? BROKEN : WHOLE;
  element.append(...rails.map((d) => shape("path", { d, class: "trace__rail" })));
  const done = shape("path", { d: WHOLE[0], class: "trace__done", pathLength: "1" });
  done.style.display = "none";
  if (!isBroken) {
    element.append(done);
    for (const [letter, x, y] of ENDS) {
      const label = shape("text", { x: String(x), y: String(y), class: "trace__letter" });
      label.textContent = letter;
      element.append(shape("circle", { cx: String(x), cy: String(y), r: "12", class: "trace__end" }), label);
    }
  }
  return {
    element,
    /** De 0, au départ, à 1, à l'arrivée ; `isFromEnd` : on est parti de B. */
    fill(progress: number, isFromEnd = false): void {
      const length = Math.min(progress, 1);
      done.style.display = progress > 0 ? "" : "none";
      done.style.strokeDasharray = `${length} 2`;
      done.style.strokeDashoffset = isFromEnd ? String(length - 1) : "0";
    },
  };
}
