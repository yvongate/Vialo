import assert from "node:assert/strict";
import { test } from "node:test";
import type { Mission } from "../src/common/api.ts";
import { TEXTS } from "../src/common/texts.ts";
import { card, countStreets, nearestFree, photoUrl } from "../src/carte/model.ts";

const texts = TEXTS.fr;
const nothing: ReadonlySet<string> = new Set();

function street(id: string, fields: Partial<Mission> = {}, longitude = -3.95): Mission {
  return {
    id,
    name: `Rue ${id}`,
    line: { type: "LineString", coordinates: [[longitude, 5.294], [longitude, 5.295]] },
    length_m: 111,
    state: "free",
    author: null,
    last_rejection: null,
    captures: [],
    ...fields,
  };
}

const show = (mission: Mission, options: { held?: string[]; inApp?: boolean; failure?: string; missions?: Mission[] } = {}) =>
  card(mission, {
    missions: options.missions ?? [mission],
    held: new Set(options.held),
    inApp: options.inApp ?? false,
    canShare: true,
    failure: options.failure ?? null,
    texts,
  });
const kinds = (mission: Mission, options = {}) => show(mission, options).actions.map((a) => a.kind);

test("dans un navigateur, aucune fiche ne propose de réserver, filmer ou abandonner", () => {
  for (const state of ["free", "reserved", "computing", "done"] as const) {
    const offered = kinds(street("a", { state }), { held: ["a"] });
    assert.deepEqual(offered.filter((kind) => kind !== "close"), [], state);
  }
});

test("dans l'application, chaque état propose ses actions", () => {
  assert.deepEqual(kinds(street("a"), { inApp: true }), ["reserve"]);
  assert.deepEqual(kinds(street("a", { state: "reserved" }), { inApp: true, held: ["a"] }), ["film", "abandon"]);
  assert.deepEqual(kinds(street("a", { state: "reserved" }), { inApp: true }), []);
  assert.deepEqual(kinds(street("a", { state: "done" }), { inApp: true, held: ["a"] }), []);
});

test("une rue filmée porte le pseudo, dans un navigateur comme dans l'application", () => {
  for (const inApp of [false, true]) {
    assert.equal(show(street("a", { state: "done", author: "aminata.k" }), { inApp }).author, "aminata.k");
    assert.equal(show(street("a", { state: "computing", author: "kofi.b" }), { inApp }).author, "kofi.b");
    assert.equal(show(street("a", { state: "done" }), { inApp }).author, null);
  }
});

test("`held` distingue la rue de ce téléphone de celle d'une autre personne", () => {
  const reserved = [street("a", { state: "reserved" }), street("b", { state: "reserved" })];
  const [mine, other] = reserved.map((mission) => show(mission, { inApp: true, held: ["a"] }));
  assert.equal(mine.statusLabel, "Réservée par vous");
  assert.equal(other.statusLabel, "Réservée par quelqu’un d’autre");
  assert.equal(show(reserved[1]).statusLabel, "Réservée");
});

test("une rue encore gardée par le téléphone mais redevenue libre reste libre", () => {
  assert.equal(show(street("a"), { held: ["a"], inApp: true }).status, "free");
});

test("`mission_not_free` dit que la rue vient d'être prise et propose la libre la plus proche", () => {
  const taken = street("a", { state: "reserved" });
  const missions = [taken, street("loin", {}, -3.9), street("près", {}, -3.949), street("x", { state: "done" }, -3.9499)];
  const view = show(taken, { inApp: true, failure: "mission_not_free", missions });
  assert.equal(view.notice?.title, "Trop tard pour celle-ci");
  assert.match(view.notice?.body ?? "", /vient d’être prise/);
  assert.equal(view.text, "Tout près, la rue près est libre : 111 m.");
  assert.deepEqual(view.actions.map((a) => [a.kind, a.target]), [["show", "près"]]);
  assert.equal(nearestFree([taken], taken), null);
  assert.deepEqual(show(taken, { inApp: true, failure: "mission_not_free" }).actions, []);
});

test("une autre erreur nomme la rue et laisse réessayer", () => {
  const view = show(street("des Puits"), { inApp: true, failure: "no_answer" });
  assert.match(view.notice?.body ?? "", /^La rue des Puits/);
  assert.deepEqual(view.actions.map((a) => a.kind), ["reserve"]);
});

test("une rue libre après un refus montre la raison, même inconnue", () => {
  const refused = (code: string) => street("a", { last_rejection: { code, message: "Message du serveur." } });
  assert.equal(show(refused("no_motion")).notice?.body, texts.refusals.no_motion);
  assert.equal(show(refused("nouveau_code")).notice?.body, "Message du serveur.");
  assert.equal(show(street("a", { state: "computing", last_rejection: { code: "low_quality", message: "" } })).notice, null);
});

test("le compte ne retient que les rues faites, et range une case par rue", () => {
  const missions = (["free", "done", "reserved", "computing", "done"] as const).map((state, i) =>
    street(String(i), { state }),
  );
  assert.deepEqual(countStreets(missions, new Set(["2"])), {
    done: 2,
    total: 5,
    cells: ["done", "done", "computing", "mine", "free"],
  });
  assert.deepEqual(countStreets([], nothing), { done: 0, total: 0, cells: [] });
});

test("la photo est celle du premier morceau de l'aller d'une rue faite", () => {
  const capture = (direction: "out" | "back", position: number, scene: string | null) => ({
    id: `${direction}${position}`,
    direction,
    position,
    task_state: "succeeded" as const,
    scene_id: scene,
  });
  const captures = [capture("back", 0, "retour"), capture("out", 1, "suite"), capture("out", 0, "début")];
  assert.equal(photoUrl(street("a", { state: "done", captures })), "/api/scenes/début/preview.jpg");
  assert.equal(photoUrl(street("a", { state: "computing", captures })), null);
  assert.equal(photoUrl(street("a", { state: "done" })), null);
});

test("un calcul en panne le dit, sans promettre le vert", () => {
  const captures = [{ id: "c", direction: "out" as const, position: 0, task_state: "failed" as const, scene_id: null }];
  assert.equal(show(street("a", { state: "computing", captures })).text, texts.interruptedText);
  assert.equal(show(street("a", { state: "computing" })).text, texts.computingText);
});
