/** Les demandes de la carte ne reviennent pas toujours dans l'ordre. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createFeed } from "../src/carte/feed.ts";
import type { Mission } from "../src/common/api.ts";

/** Chaque demande au serveur attend qu'on la serve. */
function page() {
  const asked: { answer: () => void; fail: () => void }[] = [];
  let redraws = 0;
  const feed = createFeed(
    () =>
      new Promise<Mission[]>((resolve, reject) =>
        asked.push({ answer: () => resolve([]), fail: () => reject(new Error("coupé")) }),
      ),
    () => redraws++,
  );
  return { feed, asked, redraws: () => redraws };
}

test("une ancienne annonce de l'application n'écrase pas la plus récente", async () => {
  for (const order of [[0, 1], [1, 0]]) {
    const { feed, asked } = page();
    const older = feed.announce([]);
    const newer = feed.announce(["rue-a"]);
    for (const index of order) asked[index].answer();

    assert.equal(await older, false, `${order} : rien à montrer pour l'ancienne`);
    assert.equal(await newer, true);
    assert.deepEqual([...feed.held], ["rue-a"], String(order));
  }
});

test("le rafraîchissement régulier ne montre pas de chargement, « Réessayer » le montre", async () => {
  const { feed, asked, redraws } = page();
  const first = feed.load();
  asked[0].fail();
  await first;
  assert.equal(feed.unreachable, true);

  const regular = feed.load();
  assert.equal(feed.retrying, false, "l'écran sans serveur reste en place");
  asked[1].fail();
  await regular;

  const before = redraws();
  const retried = feed.retry();
  assert.equal(feed.retrying, true);
  assert.equal(redraws(), before + 1);
  asked[2].answer();
  await retried;
  assert.equal(feed.retrying, false);
  assert.equal(feed.unreachable, false);
  assert.deepEqual(feed.missions, []);
});

test("une demande plus récente clôt le chargement de « Réessayer »", async () => {
  const { feed, asked } = page();
  const retried = feed.retry();
  const announced = feed.announce([]);
  asked[0].answer();
  asked[1].answer();
  await Promise.all([retried, announced]);
  assert.equal(feed.retrying, false);
});
