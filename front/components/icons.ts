/** Les quelques icônes des pages, dessinées au trait. Décoratives : le mot est toujours à côté. */
const PATHS = {
  close: "M6 6l12 12M18 6L6 18",
  back: "M19 12H5M11 6l-6 6 6 6",
  up: "M6 15l6-6 6 6",
  down: "M6 9l6 6 6-6",
  turn: "M7 20V9a4.5 4.5 0 0 1 9 0v8M12 13.5l4 4 4-4",
  lock: "M8 11V8a4 4 0 0 1 8 0v3M6 11h12v9H6z",
  fullscreen: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  alert: "M12 3.5L2.5 20h19L12 3.5zM12 10v4.5M12 17.2v.1",
  offline: "M3 3l18 18M2.5 9a15 15 0 0 1 4.6-2.9M21.5 9A15 15 0 0 0 11 5.1M6 13a10 10 0 0 1 4-2.4M18 13a10 10 0 0 0-2.2-1.6M9.3 16.6a5 5 0 0 1 5.4 0M12 20v.1",
};

export type IconName = keyof typeof PATHS;

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "icon");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", PATHS[name]);
  svg.append(path);
  return svg;
}
