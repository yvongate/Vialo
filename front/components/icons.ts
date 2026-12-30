/** Les quelques icônes des pages, dessinées au trait. Décoratives : le mot est toujours à côté. */
const PATHS = {
  close: "M6 6l12 12M18 6L6 18",
  alert: "M12 3.5L2.5 20h19L12 3.5zM12 10v4.5M12 17.2v.1",
  offline: "M3 3l18 18M2.5 9a15 15 0 0 1 4.6-2.9M21.5 9A15 15 0 0 0 11 5.1M6 13a10 10 0 0 1 4-2.4M18 13a10 10 0 0 0-2.2-1.6M9.3 16.6a5 5 0 0 1 5.4 0M12 20v.1",
};

export function icon(name: keyof typeof PATHS): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "icon");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", PATHS[name]);
  svg.append(path);
  return svg;
}
