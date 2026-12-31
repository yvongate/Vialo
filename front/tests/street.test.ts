/** E05-REQ-08 : le demi-tour ouvre l'autre sens au même endroit de la rue. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { Street } from "../src/visite/street.ts";

/** Aller : trois morceaux de 10 m ; retour : deux de 12 m. Une « scène » est son nom, et chaque
 * chargement attend qu'on le serve. */
function street(back = [12, 12]) {
  const loads: { name: string; succeed: () => void; fail: () => void }[] = [];
  const alive = new Set(["out0"]);
  let most = 1;
  const road = new Street<string>(
    { out: [10, 10, 10], back },
    "out0",
    (way, index) => {
      const name = `${way}${index}`;
      return new Promise<string>((resolve, reject) =>
        loads.push({
          name,
          succeed: () => {
            alive.add(name);
            most = Math.max(most, alive.size);
            resolve(name);
          },
          fail: () => reject(new Error("404")),
        }),
      );
    },
    (scene) => void alive.delete(scene),
  );
  const { walker } = road;
  const settle = () => new Promise((done) => setImmediate(done));
  /** Des images de 100 ms ; chaque chargement demandé est servi si `isServed`. */
  async function frames(count = 60, isServed = true) {
    let status = null;
    let served = loads.length;
    for (let i = 0; i < count; i++) {
      walker.advance(0.1);
      status = road.follow();
      if (isServed) while (served < loads.length) loads[served++].succeed();
      await settle();
    }
    return status;
  }
  async function go(position: number) {
    walker.go(position);
    await frames();
  }
  async function turn() {
    const done = road.turnAround();
    await settle();
    loads.at(-1)!.succeed();
    await done;
    await frames();
  }
  return { road, walker, loads, alive, frames, settle, go, turn, most: () => most };
}

test("au milieu de la rue, le demi-tour repart dans l'autre sens au même endroit", async () => {
  const { road, walker, loads, alive, go, turn, most } = street();
  await go(12); // 40 % du chemin, soit 60 % du retour : 14,4 m
  await turn();

  assert.equal(road.way, "back");
  assert.equal(road.chain.length, 24);
  assert.ok(Math.abs(walker.current - 14.4) < 1e-9, `${walker.current}`);
  assert.equal(road.chain.scene, "back1");
  assert.ok(Math.abs(road.chain.local(walker.current) - 2.4) < 1e-9);
  assert.equal(walker.length, 24, "la marche va jusqu'au bout du retour");
  assert.ok([...alive].every((name) => name.startsWith("back")), `${[...alive]}`);
  assert.ok(most() <= 2, "deux scènes au plus en mémoire");

  await turn(); // et l'on revient où l'on était
  assert.equal(road.way, "out");
  assert.ok(Math.abs(walker.current - 12) < 1e-9);
  assert.equal(road.chain.scene, "out1");
  assert.equal(loads.filter((load) => load.name === "back1").length, 1);
});

test("au point B, le demi-tour est le départ du retour", async () => {
  const { road, walker, go, turn } = street();
  await go(30);
  await turn();
  assert.equal(walker.current, 0);
  assert.equal(road.chain.scene, "back0");
});

test("pendant le demi-tour, on ne bouge pas et la scène reste", async () => {
  const { road, walker, loads, frames } = street();
  walker.go(5);
  await frames();
  const done = road.turnAround();
  walker.walking = 1;
  road.seek(0.9);
  assert.equal(await frames(20, false), "turning");
  assert.equal(walker.current, 5);
  assert.equal(road.chain.scene, "out0");
  void road.turnAround(); // un second appui ne demande rien
  assert.equal(loads.length, 1);
  loads[0].succeed();
  await done;
  assert.equal(road.way, "back");
});

test("une voisine en cours de chargement ne fait pas une troisième scène", async () => {
  const { road, walker, loads, alive, settle, frames, most } = street();
  walker.go(8); // la suite se prépare
  await frames(40, false);
  assert.deepEqual(loads.map((load) => load.name), ["out1"]);
  const done = road.turnAround();
  await settle();
  assert.equal(loads.length, 1, "l'autre sens attend la fin du chargement");
  loads[0].succeed();
  await settle();
  loads[1].succeed();
  await done;
  assert.equal(most(), 2);
  assert.deepEqual([...alive], ["back1"]);
});

test("un autre sens qui ne se charge pas : on reste, et l'on peut réessayer", async () => {
  const { road, walker, loads, frames, settle, go, turn } = street();
  await go(5);
  const done = road.turnAround();
  await settle();
  loads.at(-1)!.fail();
  await done;

  assert.equal(await frames(1), "turnFailed");
  assert.equal(road.way, "out");
  assert.equal(walker.current, 5);
  walker.go(6);
  assert.equal(await frames(), null, "le message part avec le pas suivant");
  await turn();
  assert.equal(road.way, "back");
});

test("sans retour, pas de demi-tour", async () => {
  const { road, loads } = street([]);
  assert.equal(road.canTurn, false);
  await road.turnAround();
  assert.equal(loads.length, 0);
});

test("le trait garde A à gauche : au retour, son début mène au bout de la marche", async () => {
  const { road, walker, go, turn, frames } = street();
  await go(30);
  await turn(); // en B, début du retour
  road.seek(0); // le point A
  await frames();
  assert.equal(walker.current, 24);
});

test("sans retour, entrer par B ouvre la fin de l'aller, sans glisser depuis A", async () => {
  const loads: number[] = [];
  const road = new Street<string>(
    { out: [10, 10, 10], back: [] },
    "out2",
    (_way, index) => {
      loads.push(index);
      return new Promise<string>(() => {});
    },
    () => {},
    "out",
    { out: [], back: [] },
    true,
  );
  assert.equal(road.walker.current, 30);
  assert.equal(road.walker.target, 30);
  assert.equal(road.chain.shown, 2);
  assert.equal(road.walker.advance(0.1), false, "rien ne bouge");
  assert.equal(road.follow(), null);
  assert.deepEqual(road.junction, { end: "B", isBehind: false });
  assert.deepEqual(loads, [], "le premier morceau n'est pas demandé");
});
