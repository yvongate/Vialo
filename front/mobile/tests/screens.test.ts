/** La logique des écrans : navigation, dessin des traits, comptes, et stockage. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { clock, toFilm } from "../src/logic/format.ts";
import { dashes, fitLine, segments, splitLine } from "../src/logic/geometry.ts";
import { back, openOver, showTab, START, startRoute } from "../src/logic/navigation.ts";
import { createStore } from "../src/logic/store.ts";
import type { HeldMission } from "../src/logic/types.ts";
import { fakeStorage } from "./fakes.ts";

test("le retour ferme l'écran du dessus, puis revient à la carte, puis quitte", () => {
  const camera = openOver(showTab("missions"), { name: "camera", missionId: "x", direction: "back" });
  assert.deepEqual(back(camera, "http://pc:8000"), showTab("missions"));
  assert.deepEqual(back(showTab("missions"), "http://pc:8000"), START);
  assert.equal(back(START, "http://pc:8000"), null);
});

test("présentation passée : l'adresse d'abord ; ensuite, la carte", () => {
  assert.deepEqual(startRoute(null, true).over, { name: "address" });
  assert.equal(back(startRoute(null, true), null), null);
  assert.deepEqual(startRoute("http://pc:8000", true), START);
});

test("la pastille compte les rues à filmer", () => {
  const mission = (recordings: HeldMission["recordings"]) => ({ recordings }) as HeldMission;
  const filmed = (direction: "out" | "back") =>
    ({ direction, position: 0 }) as HeldMission["recordings"][number];
  assert.equal(
    toFilm([mission([]), mission([filmed("out")]), mission([filmed("out"), filmed("back")])]),
    2,
    "à filmer ou à finir",
  );
  assert.equal(clock(58_900), "0:58");
  assert.equal(clock(61_000), "1:01");
});

test("un fichier d'état abîmé laisse la place à la copie précédente", () => {
  const good = JSON.stringify({ version: 1, server: "http://pc:8000", held: [] });
  const store = createStore({ read: () => ["{ coupé", good], write: () => {} });
  assert.equal(store.get().server, "http://pc:8000");
});

test("une écriture ratée ne change rien", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  storage.broken = true;
  assert.throws(() => store.setServer("http://pc:8000"));
  assert.equal(store.get().server, null);
});

test("la rue est dessinée sans déformation, le nord en haut", () => {
  const [a, b] = fitLine([[0, 0], [0.001, 0.001]], 100, 200, 10);
  assert.ok(b[0] > a[0] && b[1] < a[1]);
  assert.ok(Math.abs(b[0] - a[0] - (a[1] - b[1])) < 0.01);
  assert.ok(Math.abs(b[0] - a[0] - 80) < 0.01, "la boîte la plus étroite décide");
  assert.deepEqual(fitLine([[1, 1], [1, 1]], 100, 100, 10), [[50, 50], [50, 50]]);
});

test("un tronçon devient un rectangle à bouts ronds, centré", () => {
  assert.deepEqual(segments([[0, 10], [20, 10]], 4), [
    { left: -2, top: 8, width: 24, height: 4, angle: 0 },
  ]);
});

test("le trait envoyé s'arrête à la part atteinte, avec une brèche si l'envoi est coupé", () => {
  const line: [number, number][] = [[0, 0], [10, 0], [10, 10]];
  assert.deepEqual(splitLine(line, 0.75), [
    [[0, 0], [10, 0], [10, 5]],
    [[10, 5], [10, 10]],
  ]);
  assert.deepEqual(splitLine(line, 0.25, 8), [
    [[0, 0], [5, 0]],
    [[10, 3], [10, 10]],
  ]);
  assert.deepEqual(splitLine(line, 0), [[], line]);
  assert.deepEqual(splitLine(line, 2), [line, []]);
});

test("un état écrit avant l'envoi se relit sans rien perdre", () => {
  const old = JSON.stringify({ version: 1, server: "http://pc:8000", held: [{ missionId: "x", recordings: [] }] });
  const store = createStore({ read: () => [old], write: () => {} });
  assert.equal(store.get().held.length, 1);
  assert.deepEqual(store.get().sent, []);
});

test("le pointillé suit les coudes", () => {
  const result = dashes([[0, 0], [10, 0], [10, 10]], 8, 4);
  assert.deepEqual(result, [
    [[0, 0], [8, 0]],
    [[10, 2], [10, 10]],
  ]);
});
