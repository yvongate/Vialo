/** E05-REQ-01, 02 et 11 : où couper un tournage. Les durées attendues sont celles du ticket. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { isTooShort, mayNeedCuts, planCuts, type Walk } from "../src/logic/cutting.ts";

const seconds = (durationMs: number) => Array.from({ length: Math.ceil(durationMs / 1000) }, (_, i) => i * 1000);

/** Les durées des morceaux, en secondes. */
function pieces(walk: Walk, keyframes = seconds(walk.durationMs)): number[] {
  const bounds = [0, ...planCuts(walk, keyframes), walk.durationMs];
  return bounds.slice(1).map((end, i) => (end - bounds[i]) / 1000);
}

const straight = (durationMs: number): Walk => ({ durationMs, walkStartMs: 0, walkEndMs: durationMs });

test("15 s à refilmer ; puis 1, 2 et 5 morceaux", () => {
  assert.equal(isTooShort(straight(15_000)), true);
  assert.equal(isTooShort(straight(20_000)), false);
  assert.deepEqual(pieces(straight(50_000)), [50]);
  assert.deepEqual(pieces(straight(85_000)), [40, 45]);
  assert.deepEqual(pieces(straight(185_000)), [40, 40, 40, 40, 25]);
  assert.equal(mayNeedCuts(straight(50_000)), false);
  assert.equal(mayNeedCuts(straight(60_000)), true);
});

test("la coupe tombe sur une image clé, sans perdre d'image", () => {
  const keyframes = [0, 13_000, 27_000, 41_500, 55_000, 68_000, 83_000, 97_000];
  assert.deepEqual(planCuts(straight(110_000), keyframes), [41_500, 83_000]);
});

test("aucun morceau ne contient qu'un tour sur soi", () => {
  // 15 s de tour à l'arrivée, juste après la coupe de 80 s.
  assert.deepEqual(pieces({ durationMs: 96_000, walkStartMs: 0, walkEndMs: 81_000 }), [40, 56]);
  // Avec ce tour, la fin dépasserait une minute : la marche restante est partagée.
  const long = { durationMs: 114_000, walkStartMs: 0, walkEndMs: 99_000 };
  assert.deepEqual(pieces(long), [40, 29, 45]);
});

test("quels que soient la marche et les tours, chaque morceau tient de 20 à 60 s et contient de la marche", () => {
  for (let walking = 20_000; walking <= 400_000; walking += 700) {
    for (const [first, last] of [[0, 0], [18_000, 18_000], [2_000, 15_000], [18_000, 0], [0, 18_000]]) {
      const walk = { walkStartMs: first, walkEndMs: first + walking, durationMs: first + walking + last };
      const bounds = [0, ...planCuts(walk, seconds(walk.durationMs)), walk.durationMs];
      bounds.slice(1).forEach((end, i) => {
        const length = end - bounds[i];
        const walked = Math.min(end, walk.walkEndMs) - Math.max(bounds[i], walk.walkStartMs);
        const where = `${JSON.stringify(walk)} morceau ${i}`;
        assert.ok(length >= 20_000 && length <= 60_000, `${where} : ${length}`);
        // Au moins ce que le worker demande : environ 5 secondes d'images utiles.
        assert.ok(walked >= 5_000, `${where} : ${walked} de marche`);
      });
    }
  }
});
