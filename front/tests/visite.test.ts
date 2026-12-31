import assert from "node:assert/strict";
import { test } from "node:test";
import { MathUtils } from "three";

import { card } from "../src/carte/model.ts";
import type { Mission } from "../src/common/api.ts";
import { cameFromMap, mapUrl, sourceOf, visitUrl } from "../src/common/pages.ts";
import { TEXTS } from "../src/common/texts.ts";
import { type Fetch, failureOf, readManifest, readScene, readStreet } from "../src/visite/load.ts";
import { dragView, holdButton, type Surface, Walker } from "../src/visite/walk.ts";

const done: Mission = {
  id: "m1",
  name: "Rue des Manguiers",
  line: { type: "LineString", coordinates: [[-3.95, 5.29], [-3.949, 5.29]] },
  length_m: 110,
  state: "done",
  author: "aminata.k",
  last_rejection: null,
  captures: [
    { id: "r", direction: "back", position: 0, task_state: "succeeded", scene_id: "retour" },
    { id: "a", direction: "out", position: 0, task_state: "succeeded", scene_id: "aller" },
  ],
};

const actions = (mission: Mission, inApp: boolean) =>
  card(mission, { missions: [mission], held: new Set(), inApp, canShare: true, failure: null, texts: TEXTS.fr }).actions;

test("la fiche d'une rue faite propose la visite, dans un navigateur et dans l'application", () => {
  for (const inApp of [false, true]) {
    assert.deepEqual(actions(done, inApp).map((a) => [a.kind, a.label]), [
      ["visit", "Visiter la rue"],
      ["share", "Partager"],
    ]);
  }
  assert.deepEqual(actions({ ...done, state: "computing" }, true).map((a) => a.kind), ["close"]);
  assert.deepEqual(actions({ ...done, captures: [] }, true), []);
});

test("la langue et le thème suivent de la carte à la visite, et au retour", () => {
  assert.equal(visitUrl("m1", "?lang=en&theme=dark"), "/visite/m1?lang=en&theme=dark");
  assert.equal(mapUrl("m1", "?lang=en"), "/?lang=en#m1");
  assert.equal(mapUrl(null, ""), "/");
  assert.deepEqual(sourceOf("/visite/m1", "?lang=fr"), { kind: "mission", id: "m1" });
  assert.deepEqual(sourceOf("/visite.html", "?scene=salon-net"), { kind: "folder", name: "salon-net" });
  assert.deepEqual(sourceOf("/visite.html", ""), { kind: "folder", name: "salon" });
});

test("le retour n'est utilisé que si la visite a été ouverte depuis la carte", () => {
  const here = "http://pc:8000";
  assert.equal(cameFromMap(`${here}/?lang=fr`, here), true);
  assert.equal(cameFromMap(`${here}/visite/m0`, here), false);
  assert.equal(cameFromMap("http://ailleurs/", here), false);
  assert.equal(cameFromMap("", here), false);
});

const json = (value: unknown) => Response.json(value);
const manifest = { schema_version: 1, scene_file: "scene.spz", path: [], anonymized: false };

/** Un faux serveur : ce qui n'est pas prévu répond 404. */
function server(routes: Record<string, () => Response>, asked: string[] = []): Fetch {
  return async (url) => {
    asked.push(url);
    return routes[url]?.() ?? Response.json({ code: "not_found" }, { status: 404 });
  };
}

const failed = async (promise: Promise<unknown>) =>
  promise.then(() => "aucune", failureOf);

test("la scène de l'aller est lue dans l'API", async () => {
  const asked: string[] = [];
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const fetcher = server(
    {
      "/api/missions/m1": () => json(done),
      "/api/scenes/aller/manifest.json": () => json(manifest),
      "/api/scenes/aller/scene.spz": () => new Response(bytes, { headers: { "content-length": "4" } }),
    },
    asked,
  );
  const street = await readStreet("m1", fetcher);
  assert.deepEqual(street, {
    name: "Rue des Manguiers",
    author: "aminata.k",
    folders: { out: ["/api/scenes/aller"], back: ["/api/scenes/retour"] },
  });
  const [folder] = street.folders.out;
  assert.equal((await readManifest(folder, fetcher)).scene_file, "scene.spz");
  const percents: number[] = [];
  assert.deepEqual(await readScene(`${folder}/scene.spz`, fetcher, (p) => percents.push(p)), bytes);
  assert.equal(percents.at(-1), 100);
  assert.deepEqual(asked, ["/api/missions/m1", "/api/scenes/aller/manifest.json", "/api/scenes/aller/scene.spz"]);
});

test("ce qui manque, un serveur muet et une version inconnue sont distingués", async () => {
  const empty = server({});
  assert.equal(await failed(readStreet("inconnue", empty)), "missing");
  assert.equal(await failed(readManifest("/api/scenes/x", empty)), "missing");
  assert.equal(await failed(readScene("/api/scenes/x/scene.spz", empty, () => {})), "missing");

  const offline: Fetch = () => Promise.reject(new TypeError("fetch failed"));
  assert.equal(await failed(readStreet("m1", offline)), "unreachable");
  const broken: Fetch = async () => new Response("", { status: 503 });
  assert.equal(await failed(readScene("/s", broken, () => {})), "unreachable");

  // Le serveur de développement répond sa page à un fichier absent.
  const page: Fetch = async () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } });
  assert.equal(await failed(readScene("/salon/scene.spz", page, () => {})), "missing");

  const newer = server({ "/s/manifest.json": () => json({ ...manifest, schema_version: 2 }) });
  assert.equal(await failed(readManifest("/s", newer)), "version");
  assert.equal(failureOf(new Error("WebGL")), "display");
});

test("une rue qui n'est pas faite n'a pas de scène à ouvrir", async () => {
  const fetcher = server({ "/api/missions/m1": () => json({ ...done, state: "free" }) });
  assert.deepEqual((await readStreet("m1", fetcher)).folders, { out: [], back: [] });
});

test("un long trajet donne ses scènes dans l'ordre, et aucune s'il en manque une", async () => {
  const piece = (position: number, scene_id: string | null, direction: "out" | "back" = "out") =>
    ({ id: `${direction}${position}`, direction, position, task_state: "succeeded", scene_id }) as const;
  const long = { ...done, captures: [piece(2, "c"), piece(0, "a"), piece(1, "b")] };
  const holed = { ...done, captures: [piece(0, "a"), piece(2, "c")] };
  const unfinished = { ...done, captures: [piece(0, "a"), piece(1, null)] };
  const both = {
    ...done,
    captures: [piece(1, "z", "back"), piece(0, "a"), piece(0, "y", "back")],
  };
  const holedBack = { ...done, captures: [piece(0, "a"), piece(1, "z", "back")] };
  const read = async (mission: Mission) =>
    (await readStreet("m1", server({ "/api/missions/m1": () => json(mission) }))).folders;

  assert.deepEqual((await read(long)).out, ["/api/scenes/a", "/api/scenes/b", "/api/scenes/c"]);
  assert.deepEqual((await read(holed)).out, []);
  assert.deepEqual((await read(unfinished)).out, []);
  assert.deepEqual(await read(both), { out: ["/api/scenes/a"], back: ["/api/scenes/y", "/api/scenes/z"] });
  assert.deepEqual(await read(holedBack), { out: ["/api/scenes/a"], back: [] }, "un sens incomplet ne s'ouvre pas");
});

const event = (type: string, fields: object = {}) => Object.assign(new Event(type), fields);

test("un appui bref fait un pas, un appui maintenu fait marcher", () => {
  const walker = new Walker(10);
  const forward = new EventTarget();
  const backward = new EventTarget();
  let clock = 0;
  holdButton(forward, 1, walker, () => clock);
  holdButton(backward, -1, walker, () => clock);

  forward.dispatchEvent(event("pointerdown"));
  clock = 100;
  forward.dispatchEvent(event("pointerup"));
  forward.dispatchEvent(event("click", { detail: 1 }));
  assert.equal(walker.target, 1);
  assert.equal(walker.walking, 0);

  forward.dispatchEvent(event("pointerdown"));
  for (let i = 0; i < 20; i++) walker.advance(0.1); // 2 s à 1,2 m/s
  clock += 2000;
  forward.dispatchEvent(event("pointerup"));
  forward.dispatchEvent(event("click", { detail: 1 }));
  assert.ok(Math.abs(walker.target - 3.4) < 1e-9, `${walker.target}`);
  assert.ok(walker.current > 2 && walker.current <= walker.target);

  // Au clavier, sans pointeur : un pas en arrière.
  backward.dispatchEvent(event("click", { detail: 0 }));
  assert.ok(Math.abs(walker.target - 2.4) < 1e-9);
});

test("la marche s'arrête aux deux bouts de la rue", () => {
  const walker = new Walker(2);
  walker.walking = -1;
  walker.advance(0.1);
  assert.equal(walker.target, 0);
  assert.equal(walker.walking, 0);
  walker.walking = 1;
  for (let i = 0; i < 100; i++) walker.advance(0.1);
  assert.equal(walker.target, 2);
  assert.equal(walker.current, 2);
  assert.equal(walker.walking, 0);
  assert.equal(walker.advance(0.1), false);
});

test("glisser le doigt tourne le regard sans avancer, toucher avance", () => {
  const walker = new Walker(10);
  let captured: number | null = null;
  const view: Surface = Object.assign(new EventTarget(), {
    setPointerCapture: (id: number) => (captured = id),
    hasPointerCapture: (id: number) => captured === id,
  });
  let looks = 0;
  dragView(view, walker, () => 0.01, () => looks++);
  const finger = (type: string, clientX: number, clientY: number) =>
    view.dispatchEvent(event(type, { isPrimary: true, pointerId: 1, clientX, clientY }));

  finger("pointerdown", 100, 100);
  finger("pointermove", 110, 95);
  finger("pointerup", 110, 95);
  assert.ok(Math.abs(walker.yaw - 0.1) < 1e-9 && Math.abs(walker.pitch + 0.05) < 1e-9);
  assert.equal(walker.target, 0);
  assert.equal(looks, 1);

  // Le regard reste dans ce qui a été filmé (AD-7).
  finger("pointerdown", 0, 0);
  finger("pointermove", 1000, 1000);
  finger("pointerup", 1000, 1000);
  assert.equal(walker.yaw, MathUtils.degToRad(20));
  assert.equal(walker.pitch, MathUtils.degToRad(12));

  finger("pointerdown", 50, 50);
  finger("pointerup", 52, 50);
  assert.equal(walker.target, 1);
});
