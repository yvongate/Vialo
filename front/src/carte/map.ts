/** La carte : un fond OpenFreeMap aux couleurs de Vialo, puis le trait de rue (DESIGN.md). */
import {
  type GeoJSONSource,
  LngLatBounds,
  Map as MapLibre,
  Marker,
  setWorkerUrl,
  type StyleSpecification,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Mission } from "../common/api.ts";
import { middle, type Status } from "./model.ts";

setWorkerUrl(workerUrl);

export interface Street {
  mission: Mission;
  status: Status;
  refused: boolean;
}

export interface Callbacks {
  onSelect: (id: string) => void;
  onBackground: () => void;
  /** Nom accessible de la pastille « dernière vidéo refusée ». */
  refusedLabel: (name: string) => string;
}

const HIT = "street-hit";
const SELECTED_ZOOM = 16.6;

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Le nom écrit sur la carte, sans le numéro qui distingue les bouts d'une même rue. */
const shortName = (name: string) =>
  name.startsWith("Rue sans nom") ? "" : name.replace(/ \(\d+\)$/, "");

function collection(streets: Street[], selected: string | null) {
  return {
    type: "FeatureCollection" as const,
    features: streets.map(({ mission, status }) => ({
      type: "Feature" as const,
      properties: {
        id: mission.id,
        name: shortName(mission.name),
        status,
        dim: selected !== null && selected !== mission.id,
      },
      geometry: mission.line,
    })),
  };
}

/** Largeur d'un trait, qui grossit avec le zoom. */
const width = (pixels: number) =>
  ["interpolate", ["exponential", 1.5], ["zoom"], 14, pixels * 0.5, 16, pixels, 19, pixels * 2] as never;

function style(data: ReturnType<typeof collection>): StyleSpecification {
  const basemap = { source: "basemap" } as const;
  const opacity = ["case", ["get", "dim"], 0.5, 1] as never;
  const street = (
    id: string,
    status: Status,
    color: string,
    pixels: number,
    extra: Record<string, unknown> = {},
  ) => ({
    id: `street-${id}`,
    type: "line" as const,
    source: "streets",
    filter: ["==", ["get", "status"], status] as never,
    layout: { "line-cap": "round" as const, "line-join": "round" as const },
    paint: { "line-color": color, "line-width": width(pixels), "line-opacity": opacity, ...extra },
  });
  const road = (id: string, classes: string[], pixels: number) => ({
    id,
    ...basemap,
    type: "line" as const,
    "source-layer": "transportation",
    filter: ["match", ["get", "class"], classes, true, false] as never,
    layout: { "line-cap": "round" as const, "line-join": "round" as const },
    paint: { "line-color": token("--map-road"), "line-width": width(pixels) },
  });
  const area = (id: string, layer: string, color: string, classes?: string[]) => ({
    id,
    ...basemap,
    type: "fill" as const,
    "source-layer": layer,
    ...(classes && { filter: ["match", ["get", "class"], classes, true, false] as never }),
    paint: { "fill-color": color },
  });

  return {
    version: 8,
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      basemap: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
      streets: { type: "geojson", data },
      // À part : si les lettres ne se chargent pas, les traits restent.
      names: { type: "geojson", data },
    },
    layers: [
      { id: "ground", type: "background", paint: { "background-color": token("--map-ground") } },
      area("landuse", "landuse", token("--map-green"), ["pitch", "stadium", "playground", "cemetery"]),
      area("landcover", "landcover", token("--map-green"), ["grass", "wood"]),
      area("park", "park", token("--map-green")),
      area("water", "water", token("--map-water")),
      area("building", "building", token("--map-building")),
      road("path", ["path", "track"], 2),
      road("minor", ["minor", "service"], 9),
      road("major", ["motorway", "trunk", "primary", "secondary", "tertiary"], 14),
      street("mine-edge", "mine", token("--text"), 11),
      street("taken", "taken", token("--reserved"), 3),
      street("computing", "computing", token("--success"), 9),
      street("computing-hollow", "computing", token("--bg"), 4.5),
      street("done", "done", token("--success"), 7),
      street("mine", "mine", token("--accent"), 6),
      street("free", "free", token("--accent-line"), 4.5, { "line-dasharray": [1.3, 2] }),
      {
        id: "street-name",
        type: "symbol",
        source: "names",
        minzoom: 15.5,
        layout: {
          "symbol-placement": "line",
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 13,
          "text-offset": [0, -1],
        },
        paint: {
          "text-color": token("--text-dim"),
          "text-halo-color": token("--map-ground"),
          "text-halo-width": 2,
          "text-opacity": opacity,
        },
      },
      // Invisible et large : la zone à toucher d'une rue.
      {
        id: HIT,
        type: "line",
        source: "streets",
        layout: { "line-cap": "round" },
        paint: { "line-width": 32, "line-opacity": 0 },
      },
    ],
  };
}

export class StreetMap {
  private readonly map: MapLibre;
  private readonly callbacks: Callbacks;
  private markers: Marker[] = [];
  private streets: Street[] = [];
  private selected: string | null = null;
  private shown = "";
  private ready = false;
  private framed = false;

  constructor(container: HTMLElement, label: string, callbacks: Callbacks) {
    this.callbacks = callbacks;
    this.map = new MapLibre({
      container,
      style: style(collection([], null)),
      center: [-3.95, 5.294],
      zoom: 15.5,
      minZoom: 12,
      maxZoom: 19,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      locale: { "Map.Title": label },
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.keyboard.disableRotation();
    // Le fond vient d'Internet : sans lui, les rues restent affichées.
    this.map.on("error", (event) => console.warn(event.error.message));
    this.map.once("style.load", () => {
      this.ready = true;
      this.draw();
    });
    this.map.on("click", (event) => {
      const [hit] = this.map.queryRenderedFeatures(event.point, { layers: [HIT] });
      if (hit) callbacks.onSelect(hit.properties.id as string);
      else callbacks.onBackground();
    });
    this.map.on("mousemove", (event) => {
      const hit = this.ready && this.map.queryRenderedFeatures(event.point, { layers: [HIT] }).length;
      this.map.getCanvas().style.cursor = hit ? "pointer" : "";
    });
  }

  /** Reprend les couleurs du thème. */
  restyle(): void {
    this.map.setStyle(style(collection(this.streets, this.selected)));
    this.draw();
  }

  update(streets: Street[], selected: string | null): void {
    // Le tracé d'une rue ne change pas : rien à redessiner si les états sont les mêmes.
    const shown = JSON.stringify([selected, streets.map((s) => [s.mission.id, s.status, s.refused])]);
    if (shown === this.shown) return;
    this.shown = shown;
    const moved = selected !== this.selected;
    this.streets = streets;
    this.selected = selected;
    this.draw();
    if (!this.framed && streets.length) {
      this.framed = true;
      this.frame();
      if (selected) this.show(selected, false);
    } else if (moved && selected) {
      this.show(selected, true);
    }
  }

  private draw(): void {
    if (this.ready) {
      const data = collection(this.streets, this.selected);
      this.map.getSource<GeoJSONSource>("streets")?.setData(data);
      this.map.getSource<GeoJSONSource>("names")?.setData(data);
    }
    for (const marker of this.markers) marker.remove();
    this.markers = [];
    for (const { mission, refused } of this.streets) {
      const line = mission.line.coordinates;
      if (mission.id === this.selected) {
        this.mark(badge("A"), line[0]);
        this.mark(badge("B"), line[line.length - 1]);
      } else if (refused) {
        const pin = document.createElement("button");
        pin.type = "button";
        pin.className = "refused-badge";
        pin.textContent = "!";
        pin.addEventListener("click", (event) => {
          event.stopPropagation();
          this.callbacks.onSelect(mission.id);
        });
        this.mark(pin, middle(line));
        pin.setAttribute("aria-label", this.callbacks.refusedLabel(mission.name));
      }
    }
  }

  private mark(element: HTMLElement, at: [number, number]): void {
    this.markers.push(new Marker({ element }).setLngLat(at).addTo(this.map));
  }

  /** Tout le quartier, entre le compteur et la légende. */
  private frame(): void {
    const bounds = new LngLatBounds();
    for (const { mission } of this.streets) {
      for (const point of mission.line.coordinates) bounds.extend(point);
    }
    const wide = innerWidth >= 900;
    const padding = wide
      ? { top: 40, bottom: 90, left: 440, right: 60 }
      : { top: 130, bottom: 110, left: 24, right: 24 };
    this.map.fitBounds(bounds, { padding, animate: false });
  }

  /** Amène la rue au milieu de ce que la fiche laisse voir. */
  private show(id: string, animate: boolean): void {
    const street = this.streets.find(({ mission }) => mission.id === id);
    if (!street) return;
    const sheet = document.querySelector<HTMLElement>(".sheet__body");
    const offset: [number, number] =
      innerWidth >= 900 ? [(sheet?.offsetWidth ?? 0) / 2, 0] : [0, -(sheet?.offsetHeight ?? 0) / 2];
    this.map.easeTo({
      center: middle(street.mission.line.coordinates),
      zoom: Math.max(this.map.getZoom(), SELECTED_ZOOM),
      offset,
      duration: animate ? 400 : 0,
    });
  }
}

function badge(letter: string): HTMLElement {
  const element = document.createElement("span");
  element.className = "end-badge";
  element.textContent = letter;
  element.setAttribute("aria-hidden", "true");
  return element;
}
