import assert from "node:assert/strict";
import { test } from "node:test";

import { ApiError, createApi, Unreachable } from "../src/logic/api.ts";
import { createStore } from "../src/logic/store.ts";
import { fakeServer, fakeStorage, RUE_A, SERVER, SESSION } from "./fakes.ts";

test("adresse fausse puis juste : injoignable, puis le serveur répond ; elle est gardée", async () => {
  const server = fakeServer();
  const storage = fakeStorage();
  const store = createStore(storage);
  assert.equal(store.get().server, null);

  store.setServer("http://192.168.1.27:8000");
  await assert.rejects(createApi(store.get().server!, server.fetch).ping(), Unreachable);

  store.setServer(SERVER);
  await createApi(SERVER, server.fetch).ping();
  // Au lancement suivant.
  assert.equal(createStore(storage).get().server, SERVER);
});

test("un serveur qui ne répond pas à temps est injoignable", async () => {
  const hang = (_url: string, init: RequestInit) =>
    new Promise<Response>((_resolve, reject) =>
      init.signal!.addEventListener("abort", () => reject(new Error("abandon"))),
    );
  await assert.rejects(createApi(SERVER, hang, 10).ping(), Unreachable);
});

test("un autre service à la même adresse n'est pas un serveur Vialo", async () => {
  const other = async () => new Response("<html>", { status: 200 });
  await assert.rejects(createApi(SERVER, other).ping(), ApiError);
});

test("un refus porte le code de l'API", async () => {
  const server = fakeServer();
  server.take(RUE_A);
  await assert.rejects(
    createApi(SERVER, server.fetch).reserve(RUE_A, SESSION.token),
    (error: ApiError) => error.status === 409 && error.code === "mission_not_free",
  );
});
