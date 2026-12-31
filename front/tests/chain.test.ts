/** E05-REQ-06 : la marche passe d'un morceau au suivant, et revient au précédent. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { Chain } from "../src/visite/chain.ts";
import { Walker } from "../src/visite/walk.ts";

/** Trois morceaux de 9 m ; une « scène » est son rang. Chaque chargement attend qu'on le serve. */
function street() {
  const loads: { index: number; succeed: () => void; fail: () => void }[] = [];
  const dropped: number[] = [];
  const chain = new Chain<number>(
    [9, 9, 9],
    0,
    (index) =>
      new Promise<number>((resolve, reject) =>
        loads.push({ index, succeed: () => resolve(index), fail: () => reject(new Error("404")) }),
      ),
    (scene) => dropped.push(scene),
  );
  const walker = new Walker(chain.length);
  /** Des images de 100 ms. */
  const frames = async (count = 50) => {
    let status = null;
    for (let i = 0; i < count; i++) {
      walker.advance(0.1);
      status = chain.follow(walker);
      await null;
    }
    return status;
  };
  const serve = async () => {
    loads.at(-1)!.succeed();
    await null;
    return frames();
  };
  return { chain, walker, loads, dropped, frames, serve };
}

test("la suite se prépare avant le bout, puis se montre à son début", async () => {
  const { chain, walker, loads, frames, serve } = street();
  walker.go(5);
  await frames();
  assert.equal(loads.length, 0);
  walker.go(7);
  await frames();
  assert.deepEqual(loads.map((load) => load.index), [1]);
  await serve();
  assert.equal(chain.shown, 0, "préparée, pas encore montrée");

  walker.go(9.5);
  await frames();
  assert.equal(chain.shown, 1);
  assert.equal(chain.scene, 1);
  assert.ok(Math.abs(chain.local(walker.current) - 0.5) < 1e-9);
});

test("en reculant au début d'un morceau, on revient à la fin du précédent", async () => {
  const { chain, walker, loads, dropped, frames, serve } = street();
  for (const position of [7, 10, 16]) {
    walker.go(position);
    await frames();
    if (loads.length) await serve();
  }
  assert.equal(chain.shown, 1);
  assert.deepEqual(dropped, [0], "deux scènes au plus en mémoire");

  walker.go(8.5);
  await frames();
  await serve();
  assert.equal(chain.shown, 0);
  assert.ok(Math.abs(chain.local(walker.current) - 8.5) < 1e-9);
});

test("en marchant plus vite que le chargement, on attend à la jointure", async () => {
  const { chain, walker, frames, serve } = street();
  walker.walking = 1;
  assert.equal(await frames(120), "loading");
  assert.equal(chain.shown, 0);
  assert.equal(walker.current, 9);
  assert.equal(walker.target, 10, "pas plus d'un pas d'avance");

  walker.walking = 0;
  assert.equal(await serve(), null);
  assert.equal(chain.shown, 1);
  assert.equal(walker.current, 10);
});

test("une suite qui ne se charge pas : on reste au bord, et le pas suivant réessaie", async () => {
  const { chain, walker, loads, frames, serve } = street();
  walker.go(9.5);
  await frames();
  loads[0].fail();
  await null;

  assert.equal(await frames(), "failed");
  assert.equal(chain.shown, 0);
  assert.equal(walker.current, 9);
  assert.equal(walker.target, 9);
  assert.equal(loads.length, 1, "pas de nouvel essai tout seul");

  walker.step(1);
  assert.equal(await frames(), "loading");
  assert.equal(loads.length, 2);
  assert.equal(await serve(), null);
  assert.equal(chain.shown, 1);
});

test("le trait mène au bout sans charger les morceaux traversés", async () => {
  const { chain, walker, loads, frames, serve } = street();
  chain.seek(walker, 25);
  await frames();
  assert.deepEqual(loads.map((load) => load.index), [2]);
  await serve();
  assert.equal(chain.shown, 2);
  assert.equal(chain.local(walker.current), 7);
});

test("une rue d'un seul morceau se visite comme avant", async () => {
  const chain = new Chain<number>([9], 0, () => Promise.reject(new Error("rien à charger")), () => {});
  const walker = new Walker(chain.length);
  chain.seek(walker, 9);
  assert.equal(walker.current, 0, "le trait fait glisser, sans saut");
  for (let i = 0; i < 100; i++) {
    walker.advance(0.1);
    assert.equal(chain.follow(walker), null);
  }
  assert.equal(chain.local(walker.current), 9);
});

test("un saut vers un morceau éloigné qui échoue se dit, tant que l'on ne bouge pas", async () => {
  const { chain, walker, loads, frames, serve } = street();
  chain.seek(walker, 25);
  await frames();
  loads[0].fail();
  await null;

  assert.equal(await frames(), "failed");
  assert.equal(await frames(), "failed", "pas seulement une image");
  assert.equal(chain.shown, 0);
  assert.equal(walker.current, 9, "au bord de ce que l'on voit");

  walker.step(-1);
  assert.equal(await frames(), null);
  assert.equal(await serve(), null, "la voisine, préparée en passant");

  // Et le même saut se retente.
  chain.seek(walker, 25);
  assert.equal(await frames(), "loading");
  assert.equal(await serve(), null);
  assert.equal(chain.shown, 2);
});
