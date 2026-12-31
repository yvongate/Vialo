/** Une réponse de réservation perdue : l'application redemande avec la même clé. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createApi, Unreachable } from "../src/logic/api.ts";
import { createMissions } from "../src/logic/missions.ts";
import { createStore } from "../src/logic/store.ts";
import { fakeFiles, fakeServer, fakeStorage, RUE_A, SERVER, SESSION, signIn } from "./fakes.ts";

/** Un téléphone connecté. `cut` : où la prochaine demande de réservation se perd. */
function phone() {
  const server = fakeServer();
  const storage = fakeStorage();
  const link = { cut: null as "before" | "after" | null };
  const keys: string[] = [];
  const fetcher = async (url: string, init: RequestInit) => {
    const isAsking = init.method === "POST" && url.endsWith("/reservation");
    if (!isAsking) return server.fetch(url, init);
    keys.push((init.headers as Record<string, string>)["X-Reservation-Key"]);
    const cut = link.cut;
    link.cut = null;
    if (cut === "before") throw new TypeError("Network request failed");
    const response = await server.fetch(url, init);
    if (cut === "after") throw new TypeError("Network request failed");
    return response;
  };
  /** L'application au lancement. */
  const launch = () => {
    const store = createStore(storage);
    return { store, missions: createMissions(store, () => createApi(SERVER, fetcher), fakeFiles()) };
  };
  signIn(createStore(storage));
  return { server, storage, link, keys, launch, ...launch() };
}

test("la réponse perdue se retrouve au retour du serveur, même après un redémarrage", async () => {
  const { link, keys, launch, missions, server } = phone();
  link.cut = "after";
  await assert.rejects(missions.reserve(RUE_A), Unreachable);
  assert.equal(server.isFree(RUE_A), false, "le serveur a réservé");

  const later = launch();
  server.online = false;
  await later.missions.recover();
  assert.equal(later.store.find(RUE_A), undefined);

  server.online = true;
  await later.missions.recover();
  assert.equal(later.store.find(RUE_A)!.token, "jeton-1111");
  assert.equal(later.store.find(RUE_A)!.name, "Rue des Manguiers");
  assert.equal("state" in later.store.find(RUE_A)!, false);
  assert.equal(keys[1], keys[0], "la même clé");
  assert.match(keys[0], /^[A-Za-z0-9_-]{22,128}$/);
  assert.deepEqual(later.store.get().asked, []);
});

test("réappuyer après une réponse perdue reprend la même réservation", async () => {
  const { link, keys, missions, store } = phone();
  link.cut = "after";
  await assert.rejects(missions.reserve(RUE_A));
  await missions.reserve(RUE_A);
  assert.equal(store.find(RUE_A)!.token, "jeton-1111");
  assert.equal(keys[1], keys[0]);
});

test("une demande jamais arrivée est oubliée : la rue reste libre", async () => {
  const { link, keys, missions, store, server } = phone();
  link.cut = "before";
  await assert.rejects(missions.reserve(RUE_A), Unreachable);
  assert.equal(store.get().asked.length, 1);

  await missions.recover();
  assert.deepEqual(store.get().asked, []);
  assert.equal(server.isFree(RUE_A), true);
  assert.equal(keys.length, 1, "rien n'est réservé à la place de la personne");
});

test("un refus clair oublie la clé", async () => {
  const { missions, store, server } = phone();
  server.take(RUE_A);
  await assert.rejects(missions.reserve(RUE_A));
  assert.deepEqual(store.get().asked, []);
});

test("la rue prise par quelqu'un d'autre entre-temps : une seule redemande", async () => {
  const { link, keys, missions, store, server } = phone();
  link.cut = "before";
  await assert.rejects(missions.reserve(RUE_A));
  server.take(RUE_A);
  await missions.recover();
  await missions.recover();
  assert.equal(keys.length, 2);
  assert.equal(store.find(RUE_A), undefined);
  assert.deepEqual(store.get().asked, []);
});

test("la clé ne se rejoue qu'avec le même pseudo sur le même serveur", async () => {
  const { link, keys, missions, store } = phone();
  link.cut = "after";
  await assert.rejects(missions.reserve(RUE_A));

  store.setSession({ ...SESSION, pseudo: "ama.d", token: "session-de-ama.d" });
  await missions.recover();
  store.setServer("http://192.168.1.30:8000");
  await missions.recover();
  assert.equal(keys.length, 1);

  store.setServer(SERVER);
  store.setSession(SESSION);
  await missions.recover();
  assert.equal(store.find(RUE_A)!.token, "jeton-1111");
});

test("téléphone plein : rien n'est demandé, puisque la clé ne peut pas être gardée", async () => {
  const { keys, missions, storage, server } = phone();
  storage.broken = true;
  await assert.rejects(missions.reserve(RUE_A));
  assert.equal(keys.length, 0);
  assert.equal(server.isFree(RUE_A), true);
});

test("la reprise laisse tranquille une demande en cours", async () => {
  const { missions, store } = phone();
  const reserving = missions.reserve(RUE_A);
  await Promise.all([reserving, missions.recover()]);
  assert.equal(store.find(RUE_A)!.token, "jeton-1111");
  assert.deepEqual(store.get().asked, []);
});
