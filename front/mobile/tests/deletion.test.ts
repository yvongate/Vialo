/** E06-REQ-14 : supprimer son compte vide le téléphone, seulement si le serveur l'accepte. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createAccounts } from "../src/logic/accounts.ts";
import { ApiError, createApi, Unreachable } from "../src/logic/api.ts";
import { createMissions } from "../src/logic/missions.ts";
import { createStore, sessionOf } from "../src/logic/store.ts";
import type { Direction, Recording, SentMission } from "../src/logic/types.ts";
import { createUploads, type UploadJob } from "../src/logic/uploads.ts";
import { fakeFiles, fakeServer, fakeStorage, RUE_A, RUE_B, SERVER, SESSION, signIn } from "./fakes.ts";

const PASSWORD = "mot-de-passe";
const RUE_C = "33333333-3333-4333-8333-333333333333";

const recording = (direction: Direction): Recording => ({
  direction,
  position: 0,
  file: `${direction}.mp4`,
  gyroFile: `${direction}.gyro.csv`,
  durationMs: 40_000,
  sizeBytes: 40_000_000,
  recordedAt: "2026-12-30T10:00:00.000Z",
});

const sent = (missionId: string, pseudo?: string): SentMission => ({
  missionId,
  reservationId: `essai-${missionId}`,
  pseudo,
  name: "Rue envoyée",
  lengthM: 150,
  line: [[-3.95, 5.294], [-3.949, 5.295]],
  state: "computing",
  rejection: null,
  sizeBytes: 80_000_000,
});

/** Le téléphone de kofi.b : la rue A filmée des deux côtés, pas encore envoyée, et la rue C partie
 * au serveur. */
async function phone() {
  const server = fakeServer();
  const storage = fakeStorage();
  const store = signIn(createStore(storage));
  const api = () => createApi(store.get().server!, server.fetch);
  const files = fakeFiles();
  const queue = new Map<string, UploadJob>();
  const cancelled: string[] = [];
  const uploader = {
    enqueue: async (job: UploadJob) => void queue.set(job.key, job),
    cancel: async (key: string) => {
      cancelled.push(key);
      queue.delete(key);
    },
    active: async () => [...queue.keys()],
  };
  const uploads = createUploads({ store, api, uploader, files });
  const accounts = createAccounts(store, api, files, uploads);
  const missions = createMissions(store, api, files, uploads);

  async function film(missionId: string) {
    await missions.reserve(missionId);
    for (const direction of ["out", "back"] as const) {
      store.setTake(missionId, direction, [recording(direction)]);
      files.present.add(`${missionId}/${direction}.mp4`).add(`${missionId}/${direction}.gyro.csv`);
    }
  }
  await film(RUE_A);
  store.send(sent(RUE_C, "kofi.b"));
  files.present.add(`${RUE_C}/reste.gyro.csv`);
  return { server, storage, store, api, files, uploader, queue, cancelled, uploads, accounts, missions, film };
}

const code = (expected: string) => (error: ApiError) => error.code === expected;
const snapshot = (p: Awaited<ReturnType<typeof phone>>) => [p.storage.content, [...p.files.present].sort()];

test("accepté : la session, les réservations et les vidéos quittent le téléphone", async () => {
  const p = await phone();
  await p.uploads.sync();
  assert.equal(p.queue.size, 2, "les envois sont en cours");

  await p.accounts.deleteAccount(PASSWORD);

  const state = p.store.get();
  assert.deepEqual([state.session, state.held, state.sent], [null, [], []]);
  assert.equal(state.server, SERVER, "l'adresse reste : elle n'est pas au compte");
  assert.deepEqual([...p.files.present], []);
  assert.deepEqual(p.cancelled.sort(), [`${RUE_A}/back.mp4`, `${RUE_A}/out.mp4`]);
  assert.equal(p.queue.size, 0);
  assert.equal(p.server.isFree(RUE_A), true);
  assert.ok(!p.storage.content!.includes(PASSWORD) && !p.storage.content!.includes(SESSION.token));
  assert.deepEqual(createStore(p.storage).get(), state);

  await p.uploads.sync();
  assert.equal(p.queue.size, 0, "rien ne repart");
});

test("sans serveur : rien n'est effacé ni arrêté, puis tout part au retour du serveur", async () => {
  const p = await phone();
  await p.uploads.sync();
  const before = snapshot(p);
  p.server.online = false;

  await assert.rejects(p.accounts.deleteAccount(PASSWORD), Unreachable);

  assert.deepEqual(snapshot(p), before);
  assert.deepEqual(p.cancelled, []);
  assert.deepEqual(sessionOf(p.store.get()), SESSION);

  // Les envois reprennent : ils n'étaient retenus que le temps de la demande.
  p.queue.clear();
  p.server.online = true;
  await p.uploads.sync();
  assert.equal(p.queue.size, 2);
  await p.accounts.deleteAccount(PASSWORD);
  assert.deepEqual([...p.files.present], []);
});

test("mauvais mot de passe : rien ne change", async () => {
  const p = await phone();
  const before = snapshot(p);

  await assert.rejects(p.accounts.deleteAccount("pas-celui-là"), code("bad_password"));

  assert.deepEqual(snapshot(p), before);
  assert.equal(p.server.isFree(RUE_A), false);
});

for (const [name, answer] of [
  ["un autre service répond 200", () => new Response("{}", { status: 200 })],
  ["une page répond 200", () => new Response("<html></html>", { status: 200 })],
  ["une panne du serveur", () => new Response("", { status: 500 })],
  ["une adresse sans cette route", () => new Response("{}", { status: 404 })],
] as const) {
  test(`${name} : rien n'est effacé`, async () => {
    const p = await phone();
    const before = snapshot(p);
    p.server.fetch = async () => answer();

    await assert.rejects(p.accounts.deleteAccount(PASSWORD), ApiError);

    assert.deepEqual(snapshot(p), before);
  });
}

test("session fermée ailleurs : elle est oubliée, les rues et les vidéos restent", async () => {
  const p = await phone();
  const [held, sentBefore, files] = [p.store.get().held, p.store.get().sent, [...p.files.present]];
  p.server.sessions.clear();

  await assert.rejects(p.accounts.deleteAccount(PASSWORD), code("session_required"));

  assert.equal(p.store.get().session, null);
  assert.deepEqual([p.store.get().held, p.store.get().sent, [...p.files.present]], [held, sentBefore, files]);
});

test("déconnecté, rien n'est demandé au serveur", async () => {
  const p = await phone();
  p.store.setSession(null);
  p.server.calls.length = 0;

  await assert.rejects(p.accounts.deleteAccount(PASSWORD), code("session_required"));

  assert.deepEqual(p.server.calls, []);
  assert.equal(p.store.get().held.length, 1);
});

test("téléphone prêté : la rue d'un autre compte et ses vidéos restent", async () => {
  const p = await phone();
  await p.accounts.signOut();
  await p.accounts.create("aminata.k", "un-secret-bien-long");
  await p.accounts.signIn("aminata.k", "un-secret-bien-long");
  await p.film(RUE_B);
  await p.accounts.signOut();
  await p.accounts.signIn("kofi.b", PASSWORD);

  await p.accounts.deleteAccount(PASSWORD);

  assert.deepEqual(
    p.store.get().held.map((mission) => mission.missionId),
    [RUE_B],
  );
  assert.ok([...p.files.present].every((path) => path.startsWith(`${RUE_B}/`)));
  assert.equal(p.files.present.size, 4);
  assert.equal(p.server.isFree(RUE_B), false);
  await p.uploads.sync();
  assert.deepEqual([...p.queue.keys()].sort(), [`${RUE_B}/back.mp4`, `${RUE_B}/out.mp4`]);
});

test("un état écrit avant que la rue note son compte : elle part avec le compte", async () => {
  const p = await phone();
  p.store.update(RUE_A, ({ pseudo: _, ...mission }) => mission);
  p.store.send(sent(RUE_B));

  await p.accounts.deleteAccount(PASSWORD);

  assert.deepEqual([p.store.get().held, p.store.get().sent], [[], []]);
});

test("un envoi qui s'arrête mal n'empêche pas d'effacer", async () => {
  const p = await phone();
  p.uploader.cancel = async () => {
    throw new Error("module");
  };

  await p.accounts.deleteAccount(PASSWORD);

  assert.deepEqual([p.store.get().held, [...p.files.present]], [[], []]);
});

test("supprimer pendant un tour d'envoi : aucun envoi ne part de la rue effacée", async () => {
  const p = await phone();
  const enqueued: string[] = [];
  let letGo = () => {};
  const blocked = new Promise<void>((resolve) => (letGo = resolve));
  p.uploader.enqueue = async (job) => {
    enqueued.push(job.key);
    await blocked;
  };
  const pass = p.uploads.sync();
  while (enqueued.length === 0) await new Promise((resolve) => setImmediate(resolve));

  await p.accounts.deleteAccount(PASSWORD);
  letGo();
  await pass;

  assert.equal(enqueued.length, 1, "le second morceau ne part pas");
  assert.deepEqual(p.store.get().held, []);
});

test("les rues annoncées comme gardées : en calcul ou faites, à ce pseudo", async () => {
  const p = await phone();
  const street = (state: string, author: string | null) => ({ state, author });
  p.server.listed = [
    street("done", "kofi.b"),
    street("computing", "kofi.b"),
    street("done", "aminata.k"),
    street("reserved", null),
  ];

  assert.equal(await p.api().countStreetsOf("kofi.b"), 2);
});

test("compte supprimé depuis un autre téléphone : la rue se dit perdue et s'abandonne", async () => {
  const p = await phone();
  await p.uploads.sync();
  assert.equal(p.queue.size, 2, "les envois ont commencé");
  await p.api().deleteAccount(SESSION.token, PASSWORD);

  p.queue.clear();
  await p.uploads.sync();
  assert.equal(p.store.find(RUE_A)!.isLost, true);
  assert.equal(p.files.present.size, 5, "les vidéos restent tant que la rue n'est pas abandonnée");

  await p.missions.abandon(RUE_A);

  assert.equal(p.store.find(RUE_A), undefined);
  assert.deepEqual([...p.files.present], [`${RUE_C}/reste.gyro.csv`]);
});
