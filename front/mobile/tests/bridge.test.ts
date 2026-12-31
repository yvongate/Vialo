import assert from "node:assert/strict";
import { test } from "node:test";

import { type AppMessage as PageSide, connectApp } from "../../src/common/app.ts";
import { createApi } from "../src/logic/api.ts";
import { createBridge, parsePageMessage } from "../src/logic/bridge.ts";
import { createMissions } from "../src/logic/missions.ts";
import { createStore } from "../src/logic/store.ts";
import { fakeFiles, fakeServer, fakeStorage, RUE_A, RUE_B, SERVER, signIn } from "./fakes.ts";

/** La page est celle de `front` : ses propres fonctions lisent et écrivent les messages. */
function open(store = signIn(createStore(fakeStorage())), server = fakeServer()) {
  const files = fakeFiles();
  const missions = createMissions(store, () => createApi(SERVER, server.fetch), files);
  const received: PageSide[] = [];
  const opened: string[] = [];
  const signAsked: string[] = [];
  let onDocument = (_event: Event) => {};
  let waiting: Promise<void> = Promise.resolve();
  const bridge = createBridge({
    store,
    missions,
    openMissions: () => opened.push("missions"),
    signIn: (missionId) => signAsked.push(missionId),
    post: (message) => onDocument({ data: JSON.stringify(message) } as unknown as Event),
  });
  const page = connectApp(
    {
      ReactNativeWebView: { postMessage: (data) => void (waiting = bridge.receive(data)) },
      addEventListener: () => {},
      document: { addEventListener: (_type, listener) => void (onDocument = listener) },
    },
    (message) => received.push(message),
  )!;
  const send = async (...message: Parameters<typeof page.send>) => {
    page.send(...message);
    await waiting;
  };
  return { store, server, files, missions, received, opened, signAsked, bridge, send };
}

const held = (...mission_ids: string[]) => ({ type: "held", mission_ids });

test("réserver : la mission et son jeton sont gardés, la page reçoit held sans le jeton", async () => {
  const { send, store, received, server } = open();
  await send({ type: "ready" });
  await send({ type: "reserve", mission_id: RUE_A });

  assert.equal(store.find(RUE_A)!.token, "jeton-1111");
  assert.equal(store.find(RUE_A)!.name, "Rue des Manguiers");
  assert.equal(server.isFree(RUE_A), false);
  assert.deepEqual(received, [held(), held(RUE_A)]);
  assert.ok(!JSON.stringify(received).includes("jeton"));
});

test("carte rouverte : la rue reste à soi ; une rue déjà prise est annoncée", async () => {
  const storage = fakeStorage();
  const server = fakeServer();
  const first = open(signIn(createStore(storage)), server);
  await first.send({ type: "ready" });
  await first.send({ type: "reserve", mission_id: RUE_A });
  first.bridge.close();

  server.take(RUE_B);
  const second = open(createStore(storage), server);
  await second.send({ type: "ready" });
  await second.send({ type: "reserve", mission_id: RUE_B });

  assert.deepEqual(second.received, [
    held(RUE_A),
    { type: "error", mission_id: RUE_B, code: "mission_not_free" },
  ]);
  assert.equal(second.store.find(RUE_B), undefined);
});

test("une rue déjà gardée n'est pas réservée deux fois : la page reçoit une réponse", async () => {
  const { send, received, server } = open();
  await send({ type: "ready" });
  await send({ type: "reserve", mission_id: RUE_A });
  const calls = server.calls.length;
  await send({ type: "reserve", mission_id: RUE_A });
  assert.equal(server.calls.length, calls);
  assert.deepEqual(received.at(-1), held(RUE_A));
});

test("jeton impossible à garder : la rue est rendue et la page est prévenue", async () => {
  const storage = fakeStorage();
  const { send, received, server } = open(signIn(createStore(storage)));
  storage.broken = true;
  await send({ type: "reserve", mission_id: RUE_A });
  assert.equal(server.isFree(RUE_A), true);
  assert.deepEqual(received, [{ type: "error", mission_id: RUE_A, code: "app_error" }]);
});

test("abandon : la mission est libre, les vidéos sont effacées", async () => {
  const { send, store, files, received, server } = open();
  await send({ type: "ready" });
  await send({ type: "reserve", mission_id: RUE_A });
  files.present.add(`${RUE_A}/aller-1.mp4`);

  await send({ type: "abandon", mission_id: RUE_A });

  assert.equal(server.isFree(RUE_A), true);
  assert.equal(store.find(RUE_A), undefined);
  assert.equal(files.present.size, 0);
  assert.deepEqual(received.at(-1), held());
});

test("abandon sans serveur : la rue et la vidéo restent", async () => {
  const { send, store, files, received, server } = open();
  await send({ type: "reserve", mission_id: RUE_A });
  files.present.add(`${RUE_A}/aller-1.mp4`);
  server.online = false;

  await send({ type: "abandon", mission_id: RUE_A });

  assert.ok(store.find(RUE_A));
  assert.equal(files.present.size, 1);
  assert.deepEqual(received, [held(RUE_A), { type: "error", mission_id: RUE_A, code: "unreachable" }]);
});

test("abandon d'une rue que le serveur a déjà libérée : le téléphone l'oublie", async () => {
  const { send, store, server } = open();
  await send({ type: "reserve", mission_id: RUE_A });
  server.missions.get(RUE_A)!.token = null;
  await send({ type: "abandon", mission_id: RUE_A });
  assert.equal(store.find(RUE_A), undefined);
});

test("abandon depuis Mes missions : la carte reçoit la nouvelle liste", async () => {
  const { send, missions, received } = open();
  await send({ type: "ready" });
  await send({ type: "reserve", mission_id: RUE_A });
  await missions.abandon(RUE_A);
  assert.deepEqual(received.at(-1), held());
});

test("film ouvre Mes missions, sans appel au serveur", async () => {
  const { send, opened, server } = open();
  await send({ type: "film", mission_id: RUE_A });
  assert.deepEqual(opened, ["missions"]);
  assert.deepEqual(server.calls, []);
});

test("un identifiant qui n'est pas un UUID est ignoré", () => {
  for (const mission_id of ["../../scenes", "", "1", `${RUE_A}/reservation`, 12, null]) {
    assert.equal(parsePageMessage(JSON.stringify({ type: "reserve", mission_id })), null);
  }
  assert.equal(parsePageMessage("pas du JSON"), null);
  assert.equal(parsePageMessage(JSON.stringify({ type: "efface", mission_id: RUE_A })), null);
});
