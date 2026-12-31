/** AD-11 : la distance parcourue d'après le GPS. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createWalk, type Fix, MAX_ACCURACY_M } from "../src/logic/distance.ts";

/** Une position à `north` mètres au nord et `east` à l'est du départ, à la seconde `s`. Vers
 * 5° de latitude, un degré fait 111,2 km au nord et 110,7 km à l'est. */
const at = (s: number, north: number, east = 0, accuracyM: number | null = 8): Fix => ({
  latitude: 5.294 + north / 111_195,
  longitude: -3.95 + east / 110_721,
  accuracyM,
  timeMs: s * 1000,
});

const near = (actual: number | null, expected: number) =>
  assert.ok(actual !== null && Math.abs(actual - expected) < 0.5, `${actual} au lieu de ${expected}`);

test("en marchant, les mètres s'ajoutent, coudes compris", () => {
  const walk = createWalk(at(0, 0));
  for (let s = 1; s <= 50; s++) walk(at(s, s));
  for (let s = 1; s < 30; s++) walk(at(50 + s, 50, s));
  // Au plus un pas de 5 m de retard, et le coude un peu coupé.
  const metres = walk(at(80, 50, 30))!;
  assert.ok(metres > 74 && metres <= 80, `${metres}`);
});

test("immobile, le tremblement du GPS ne compte pas", () => {
  const walk = createWalk(at(0, 0));
  let metres: number | null = null;
  for (let s = 1; s <= 120; s++) metres = walk(at(s, (s % 3) - 1, ((s * 7) % 5) - 2));
  assert.equal(metres, 0);
});

test("un saut impossible à pied est ignoré", () => {
  const walk = createWalk(at(0, 0));
  walk(at(5, 6));
  near(walk(at(6, 200)), 6);
  near(walk(at(11, 12)), 12);
});

test("une position floue ne donne pas de mesure, et la suivante rattrape la marche", () => {
  const walk = createWalk(at(0, 0));
  near(walk(at(10, 10)), 10);
  assert.equal(walk(at(20, 90, 0, MAX_ACCURACY_M + 1)), null);
  assert.equal(walk(at(21, 21, 0, null)), null);
  near(walk(at(30, 30)), 30);
});

test("sans position au départ, le compte part de la première reçue", () => {
  const walk = createWalk();
  assert.equal(walk(at(3, 40)), 0);
  near(walk(at(13, 50)), 10);
});
