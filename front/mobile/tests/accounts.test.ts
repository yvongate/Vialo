/** E06 : le compte dans l'application. Le faux serveur suit docs/contract.yaml. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { codeDigits, createAccounts, formatCode } from "../src/logic/accounts.ts";
import { ApiError, createApi } from "../src/logic/api.ts";
import { createBridge } from "../src/logic/bridge.ts";
import { createMissions } from "../src/logic/missions.ts";
import { createStore, sessionOf } from "../src/logic/store.ts";
import { fakeFiles, fakeServer, fakeStorage, RUE_A, SERVER, SESSION, signIn } from "./fakes.ts";

function phone(server = fakeServer(), storage = fakeStorage()) {
  const store = createStore(storage);
  if (!store.get().server) store.setServer(SERVER);
  const api = () => createApi(store.get().server!, server.fetch);
  const files = fakeFiles();
  const uploads = { cancel: async () => {}, hold: () => () => {} };
  const accounts = createAccounts(store, api, files, uploads);
  const missions = createMissions(store, api, files);
  return { server, storage, store, api, accounts, missions, session: () => sessionOf(store.get()) };
}

const code = (expected: string) => (error: ApiError) => error.code === expected;

test("créer, se connecter : la session est gardée, jamais le mot de passe", async () => {
  const { accounts, storage, session, missions, store } = phone();
  await accounts.create("Aminata.K", "un-secret-bien-long");
  assert.equal(session(), null, "créer n'ouvre pas la session");

  await accounts.signIn("aminata.k", "un-secret-bien-long");

  assert.equal(session()!.pseudo, "Aminata.K", "le pseudo tel que le serveur l'a gardé");
  assert.ok(!storage.content!.includes("un-secret-bien-long"));
  assert.equal(sessionOf(createStore(storage).get())!.token, session()!.token);
  await missions.reserve(RUE_A);
  assert.ok(store.find(RUE_A));
});

test("pseudo pris, puis mauvais mot de passe : refus, personne n'est connecté", async () => {
  const { accounts, session } = phone();
  await assert.rejects(accounts.create("KOFI.B", "un-autre-secret"), code("pseudo_taken"));
  await assert.rejects(accounts.signIn("kofi.b", "faux-mot-de-passe"), code("bad_credentials"));
  assert.equal(session(), null);
});

test("code de secours : le nouveau mot de passe connecte, l'ancien ne marche plus", async () => {
  const { server, accounts, storage, session, missions, store } = phone();
  server.resetCodes.set("kofi.b", { code: "418207", isExpired: false });

  await accounts.resetPassword("Kofi.B", codeDigits("418 207"), "un-nouveau-secret");

  assert.equal(session()!.pseudo, "kofi.b", "le pseudo tel que le serveur l'a gardé");
  assert.ok(!storage.content!.includes("un-nouveau-secret") && !storage.content!.includes("418207"));
  assert.equal(sessionOf(createStore(storage).get())!.token, session()!.token);
  await missions.reserve(RUE_A);
  assert.ok(store.find(RUE_A));
  await assert.rejects(accounts.signIn("kofi.b", "mot-de-passe"), code("bad_credentials"));
});

test("code faux ou expiré, mot de passe trop court : refus, personne n'est connecté", async () => {
  const { server, accounts, session } = phone();
  server.resetCodes.set("kofi.b", { code: "418207", isExpired: false });
  await assert.rejects(accounts.resetPassword("kofi.b", "000000", "un-nouveau-secret"), code("bad_reset_code"));
  await assert.rejects(accounts.resetPassword("inconnu", "418207", "un-nouveau-secret"), code("bad_reset_code"));
  await assert.rejects(accounts.resetPassword("kofi.b", "418207", "court"), code("invalid_password"));

  server.resetCodes.get("kofi.b")!.isExpired = true;
  await assert.rejects(accounts.resetPassword("kofi.b", "418207", "un-nouveau-secret"), code("reset_code_expired"));
  assert.equal(session(), null);
});

test("un code se saisit avec ou sans espace, six chiffres au plus", () => {
  assert.equal(formatCode("4"), "4");
  assert.equal(formatCode("418"), "418");
  assert.equal(formatCode("4182"), "418 2");
  assert.equal(formatCode("418 207"), "418 207");
  assert.equal(formatCode("418-2079"), "418 207");
  assert.equal(codeDigits("418 207"), "418207");
  assert.equal(codeDigits("004 200"), "004200");
  assert.equal(codeDigits("abc"), "");
});

test("sans session, rien n'est demandé au serveur et la carte ouvre la connexion", async () => {
  const { server, store, missions, accounts } = phone();
  const received: unknown[] = [];
  const asked: string[] = [];
  const bridge = createBridge({
    store,
    missions,
    post: (message) => received.push(message),
    openMissions: () => {},
    signIn: (missionId) => asked.push(missionId),
  });

  await bridge.receive(JSON.stringify({ type: "reserve", mission_id: RUE_A }));

  assert.deepEqual(asked, [RUE_A]);
  assert.deepEqual(received, [{ type: "error", mission_id: RUE_A, code: "session_required" }]);
  assert.deepEqual(server.calls, []);

  // Connectée, la personne réserve la rue choisie : la page l'apprend, sans recevoir de jeton.
  await accounts.signIn("kofi.b", "mot-de-passe");
  await missions.reserve(RUE_A);
  assert.deepEqual(received.at(-1), { type: "held", mission_ids: [RUE_A] });
  assert.ok(!JSON.stringify(received).includes(sessionOf(store.get())!.token));
});

test("une session que le serveur ne connaît plus est oubliée", async () => {
  const { server, store, missions, session } = phone();
  signIn(store);
  server.sessions.clear();

  await assert.rejects(missions.reserve(RUE_A), code("session_required"));

  assert.equal(session(), null);
  assert.equal(store.find(RUE_A), undefined);
  assert.equal(server.isFree(RUE_A), true);
});

test("serveur injoignable : la session reste", async () => {
  const { server, store, missions, session } = phone();
  signIn(store);
  server.online = false;
  await assert.rejects(missions.reserve(RUE_A));
  assert.deepEqual(session(), SESSION);
});

test("le jeton ne part pas vers une autre adresse, et resservira à la sienne", async () => {
  const { server, store, missions, session } = phone();
  signIn(store);
  server.address = "http://10.0.0.7:8000";
  store.setServer(server.address);

  assert.equal(session(), null);
  await assert.rejects(missions.reserve(RUE_A), code("session_required"));
  assert.deepEqual(server.calls, []);

  store.setServer(SERVER);
  assert.deepEqual(session(), SESSION);
});

test("se déconnecter : le jeton est oublié, et fermé sur le serveur quand il répond", async () => {
  const { server, store, accounts, session } = phone();
  signIn(store);
  await accounts.signOut();
  assert.equal(session(), null);
  assert.equal(server.sessions.has(SESSION.token), false);

  signIn(store);
  server.online = false;
  await accounts.signOut();
  assert.equal(session(), null);
  assert.equal(store.get().session, null);
});

test("se déconnecter garde les rues réservées : leur envoi a son propre jeton", async () => {
  const { store, missions, accounts } = phone();
  signIn(store);
  await missions.reserve(RUE_A);
  await accounts.signOut();
  assert.ok(store.find(RUE_A)!.token);
});

test("un état écrit avant les comptes se relit, déconnecté", () => {
  const old = JSON.stringify({ version: 1, server: SERVER, held: [], sent: [] });
  const store = createStore({ read: () => [old], write: () => {} });
  assert.equal(store.get().server, SERVER);
  assert.equal(store.get().session, null);
});

test("« Vos rues sur la carte » : les rues faites à ce pseudo seulement", async () => {
  const { server, api } = phone();
  const line = { type: "LineString", coordinates: [[-3.95, 5.294], [-3.949, 5.295]] };
  const street = (id: string, state: string, author: string | null) => ({
    id,
    name: `Rue ${id}`,
    length_m: 150,
    line,
    state,
    author,
  });
  server.listed = [
    street("a", "done", "kofi.b"),
    street("b", "done", "aminata.k"),
    street("c", "computing", "kofi.b"),
    street("d", "done", null),
  ];

  const streets = await api().streetsOf("kofi.b");

  assert.deepEqual(streets, [{ id: "a", name: "Rue a", lengthM: 150, line: line.coordinates }]);
});
