/** Avant de filmer : ce qui n'est montré qu'une fois, la place et la batterie (E08-REQ-02 à 06). */
import assert from "node:assert/strict";
import { test } from "node:test";

import { back, openOver, START, startRoute } from "../src/logic/navigation.ts";
import {
  beforeFilming,
  neededBytes,
  type Preparation,
  type Resources,
  spaceFigures,
} from "../src/logic/preparation.ts";
import { createStore } from "../src/logic/store.ts";
import type { HeldMission } from "../src/logic/types.ts";
import { fakeStorage, SERVER } from "./fakes.ts";

const MANGUIERS = { lengthM: 180, recordings: [] } as unknown as HeldMission;
const filmed = (...directions: ("out" | "back")[]) =>
  ({ lengthM: 180, recordings: directions.map((direction) => ({ direction })) }) as unknown as HeldMission;
const PHONE: Resources = { freeBytes: 2_000_000_000, batteryPercent: 80, isCharging: false };

const ready = (change: Partial<Preparation> = {}) =>
  beforeFilming({
    seen: { intro: true, gestures: true, access: true, notifications: false },
    mission: MANGUIERS,
    direction: "out",
    resources: PHONE,
    isBatteryAccepted: false,
    ...change,
  });

test("premier lancement : la présentation, puis l'adresse ; ensuite, la carte directement", () => {
  const storage = fakeStorage();
  const launch = () => {
    const { server, seen } = createStore(storage).get();
    return startRoute(server, seen.intro);
  };
  assert.deepEqual(launch().over, { name: "intro" });
  assert.deepEqual(launch().over, { name: "intro" }, "quittée en route : elle revient");

  createStore(storage).markSeen("intro");
  assert.deepEqual(launch().over, { name: "address" });

  createStore(storage).setServer(SERVER);
  assert.deepEqual(launch(), START);
});

test("sans serveur, le retour ne dévoile pas la carte derrière la présentation", () => {
  assert.equal(back(startRoute(null, false), null), null);
  assert.deepEqual(back(openOver(START, { name: "intro" }), SERVER), START, "revue plus tard : se ferme");
});

test("les gestes puis les accès sont montrés au premier tournage, et plus ensuite", () => {
  const storage = fakeStorage();
  const step = () => ready({ seen: createStore(storage).get().seen });
  assert.equal(step(), "gestures");
  createStore(storage).markSeen("gestures");
  assert.equal(step(), "access", "avant la question d'Android");
  createStore(storage).markSeen("access");
  assert.equal(step(), "camera");
});

test("un état écrit avant la présentation se relit, et rien n'y est tenu pour vu", () => {
  const old = JSON.stringify({ version: 1, server: SERVER, held: [] });
  const { seen } = createStore({ read: () => [old], write: () => {} }).get();
  assert.deepEqual(seen, { intro: false, gestures: false, access: false, notifications: false });
});

/** 180 m et deux tours sur soi de 18 secondes : 216 secondes de vidéo par sens. */
const TAKE = 456_000_000;

test("la place des sens à écrire, et d'une copie le temps de la découpe", () => {
  // Aller et retour : l'aller reste dans le téléphone pendant que le retour s'écrit puis se découpe.
  assert.equal(neededBytes(MANGUIERS, "out"), 3 * TAKE);
  assert.equal(neededBytes(filmed("out"), "back"), 2 * TAKE);
  assert.equal(neededBytes(filmed("out", "back"), "out"), 2 * TAKE, "refilmer un sens");
  assert.equal(neededBytes(filmed("out"), "out"), 3 * TAKE, "refilmer l'aller avant le retour");
});

test("une rue très courte : les tours sur soi pèsent plus que la marche", () => {
  const short = { ...MANGUIERS, lengthM: 20 };
  // 20 s de marche et 36 s de tours, à 2,1 Mo par seconde.
  assert.equal(neededBytes(short, "out"), Math.round(3 * 56 * (380_000_000 / 180)));
});

test("place insuffisante : la caméra reste fermée, avec les Mo manquants", () => {
  const resources = { ...PHONE, freeBytes: 450_400_000 };
  assert.equal(ready({ resources }), "space");
  assert.deepEqual(spaceFigures(resources.freeBytes, neededBytes(MANGUIERS, "out")), {
    free: 450,
    required: 1368,
    missing: 918,
  });
  assert.equal(ready({ resources, isBatteryAccepted: true }), "space", "la place ne se force pas");
  // Assez pour la vidéo, pas pour la découper.
  const one = { mission: filmed("out"), direction: "back" as const };
  assert.equal(ready({ ...one, resources: { ...PHONE, freeBytes: 500_000_000 } }), "space");
  assert.equal(ready({ ...one, resources: { ...PHONE, freeBytes: 2 * TAKE } }), "camera");
  assert.equal(ready({ resources: { ...PHONE, freeBytes: 3 * TAKE } }), "camera");
  assert.equal(ready({ resources: { ...PHONE, freeBytes: 3 * TAKE - 1 } }), "space");
  assert.equal(spaceFigures(3 * TAKE - 1, 3 * TAKE).missing, 1, "jamais « il manque 0 Mo »");
});

test("batterie faible : un avertissement que l'on peut passer", () => {
  const resources = { ...PHONE, batteryPercent: 15 };
  assert.equal(ready({ resources }), "battery");
  assert.equal(ready({ resources, isBatteryAccepted: true }), "camera");
  assert.equal(ready({ resources: { ...resources, isCharging: true } }), "camera");
  assert.equal(ready({ resources: { ...PHONE, batteryPercent: 16 } }), "camera");
  assert.equal(ready({ resources: { ...PHONE, batteryPercent: null } }), "camera");
});

test("la caméra attend la lecture du téléphone, et s'ouvre si elle échoue", () => {
  assert.equal(ready({ resources: undefined }), "checking");
  assert.equal(ready({ resources: null }), "camera");
});
