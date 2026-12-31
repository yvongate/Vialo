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

test("760 Mo pour 180 m aller et retour ; la moitié quand il ne reste qu'un sens à écrire", () => {
  assert.equal(neededBytes(MANGUIERS, "out"), 760_000_000);
  assert.equal(neededBytes(filmed("out"), "back"), 380_000_000);
  assert.equal(neededBytes(filmed("out", "back"), "out"), 380_000_000, "refilmer un sens");
  assert.equal(neededBytes(filmed("out"), "out"), 760_000_000, "refilmer l'aller avant le retour");
  assert.equal(neededBytes({ ...MANGUIERS, lengthM: 90 }, "out"), 380_000_000);
});

test("place insuffisante : la caméra reste fermée, avec les Mo manquants", () => {
  const resources = { ...PHONE, freeBytes: 450_400_000 };
  assert.equal(ready({ resources }), "space");
  assert.deepEqual(spaceFigures(resources.freeBytes, neededBytes(MANGUIERS, "out")), {
    free: 450,
    required: 760,
    missing: 310,
  });
  assert.equal(ready({ resources, isBatteryAccepted: true }), "space", "la place ne se force pas");
  assert.equal(ready({ resources, mission: filmed("out"), direction: "back" }), "camera");
  assert.equal(ready({ resources: { ...PHONE, freeBytes: 760_000_000 } }), "camera");
  assert.equal(ready({ resources: { ...PHONE, freeBytes: 759_999_999 } }), "space");
  assert.equal(spaceFigures(759_999_999, 760_000_000).missing, 1, "jamais « il manque 0 Mo »");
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
