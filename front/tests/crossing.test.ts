/** E07 : les flèches du carrefour, et l'entrée dans la rue voisine. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Neighbor } from "../src/common/api.ts";
import {
  entryOf,
  mapUrl,
  neighborUrl,
  noteCrossing,
  openedFromMap,
  sourceOf,
  takeCrossing,
} from "../src/common/pages.ts";
import { TEXTS } from "../src/common/texts.ts";
import { arrowsAt, sideOf } from "../src/visite/crossing.ts";
import { failureOf, readNeighbors } from "../src/visite/load.ts";
import { Street } from "../src/visite/street.ts";

const neighbor = (name: string, end: "A" | "B", turn: number): Neighbor => ({
  mission_id: name,
  name,
  end,
  neighbor_end: "A",
  turn_deg: turn,
});
const around = [
  neighbor("droite", "B", 90),
  neighbor("gauche", "B", -90),
  neighbor("tout droit", "B", 0),
  neighbor("au départ", "A", 45),
];
const sides = (arrows: ReturnType<typeof arrowsAt>) =>
  arrows.map((arrow) => [arrow.neighbor.name, sideOf(arrow.turn)]);

test("une flèche par rue du bout atteint, de gauche à droite, et aucune ailleurs", () => {
  assert.deepEqual(sides(arrowsAt(around, { end: "B", isBehind: false })), [
    ["gauche", "left"],
    ["tout droit", "ahead"],
    ["droite", "right"],
  ]);
  assert.deepEqual(arrowsAt(around, null), []);
  assert.deepEqual(arrowsAt([neighbor("droite", "B", 90)], { end: "A", isBehind: false }), []);
});

test("dos au bout, les côtés s'inversent et la rue d'en face est derrière", () => {
  assert.deepEqual(sides(arrowsAt(around, { end: "B", isBehind: true })), [
    ["tout droit", "behind"],
    ["droite", "left"],
    ["gauche", "right"],
  ]);
});

/** Une rue de 20 m à l'aller comme au retour, en un seul morceau, entrée par le sens `way`. */
function street(way: "out" | "back" = "out") {
  const road = new Street<string>({ out: [20], back: [20] }, way, async (w) => w, () => {}, way);
  async function frames(position?: number) {
    if (position !== undefined) road.walker.go(position);
    for (let i = 0; i < 60; i++) {
      road.walker.advance(0.1);
      road.follow();
      await new Promise((done) => setImmediate(done));
    }
    return road.junction;
  }
  return { road, frames };
}

test("on arrive à un bout en marchant : devant soi en fin de rue, dans son dos au départ", async () => {
  const { frames } = street();
  assert.equal(await frames(), null); // la visite s'ouvre : rien n'encombre la vue
  assert.equal(await frames(10), null);
  assert.deepEqual(await frames(20), { end: "B", isBehind: false });
  assert.deepEqual(await frames(0), { end: "A", isBehind: true });
});

test("entré par B, on marche vers A dans le retour", async () => {
  const { road, frames } = street("back");
  assert.equal(road.way, "back");
  assert.equal(await frames(), null); // à peine arrivé de ce carrefour
  assert.deepEqual(await frames(20), { end: "A", isBehind: false });
  assert.deepEqual(await frames(0), { end: "B", isBehind: true });
});

test("après un demi-tour au départ, le bout est devant soi", async () => {
  const { road, frames } = street();
  await road.turnAround();
  assert.deepEqual(await frames(), { end: "A", isBehind: false });
  await road.turnAround(); // de nouveau au départ, sans avoir marché : rien
  assert.equal(await frames(), null);
});

test("la flèche mène à la rue voisine par son bout, et la carte ne le retient pas", () => {
  const url = neighborUrl("m2", "B", "?lang=en&bout=A");
  assert.equal(url, "/visite/m2?lang=en&bout=B");
  const [path, search] = url.split("?");
  assert.deepEqual(sourceOf(path, `?${search}`), { kind: "mission", id: "m2" });
  assert.equal(entryOf(`?${search}`), "B");
  assert.equal(entryOf("?lang=en"), null);
  assert.equal(entryOf("?bout=C"), null);
  assert.equal(mapUrl("m2", `?${search}`), "/?lang=en#m2");
  assert.equal(mapUrl("m2", "?bout=B"), "/#m2");
  assert.equal(TEXTS.fr.crossing("Rue du Marché", "right"), "Rue du Marché, à droite");
});

test("les voisines sont demandées à l'API, et une panne se dit", async () => {
  const asked: string[] = [];
  const found = await readNeighbors("m1", async (url) => {
    asked.push(url);
    return Response.json([neighbor("droite", "B", 90)]);
  });
  assert.deepEqual(asked, ["/api/missions/m1/neighbors"]);
  assert.deepEqual(found, [neighbor("droite", "B", 90)]);
  const down = readNeighbors("m1", async () => new Response("", { status: 500 }));
  assert.equal(await down.then(() => "aucune", failureOf), "unreachable");
});

/** La mémoire d'un onglet. */
function tab() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}
const ORIGIN = "http://pc:8000";
const FROM_MAP = `${ORIGIN}/?lang=fr`;
/** Après un carrefour, la page précédente est une visite. */
const FROM_VISIT = `${ORIGIN}/visite/a`;

test("après un carrefour, la carte retrouvée montre la rue atteinte, pas celle du départ", () => {
  const memory = tab();
  noteCrossing(memory, FROM_MAP, ORIGIN, "a", "b");
  assert.equal(openedFromMap(memory, FROM_VISIT, ORIGIN, "b"), true, "le retour mène encore à la carte");

  noteCrossing(memory, FROM_VISIT, ORIGIN, "b", "c");
  assert.equal(openedFromMap(memory, FROM_VISIT, ORIGIN, "c"), true);

  assert.equal(takeCrossing(memory), "c");
  assert.equal(takeCrossing(memory), null, "une seule fois");
});

test("une visite ouverte sans la carte ne note rien", () => {
  const memory = tab();
  noteCrossing(memory, "", ORIGIN, "a", "b");
  assert.equal(takeCrossing(memory), null);
  assert.equal(openedFromMap(memory, FROM_VISIT, ORIGIN, "b"), false);
  assert.equal(openedFromMap(null, FROM_MAP, ORIGIN, "b"), true, "sans mémoire, la page précédente");
});
