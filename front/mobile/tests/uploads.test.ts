/** E02-REQ-08 à 16 : envoyer, reprendre, recréer, effacer et suivre. Le module Kotlin est remplacé
 * par un envoyeur qui garde les envois du « serveur » comme le protocole tus. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createApi } from "../src/logic/api.ts";
import { createMissions } from "../src/logic/missions.ts";
import { createStore } from "../src/logic/store.ts";
import { trackedMissions } from "../src/logic/tracking.ts";
import type { Direction, Recording } from "../src/logic/types.ts";
import { createUploads, type UploadEvent, type UploadJob, type Uploads } from "../src/logic/uploads.ts";
import { fakeFiles, fakeServer, fakeStorage, RUE_A, RUE_B, SERVER } from "./fakes.ts";

const SIZE = 40_000_000;
const ESSAY = `essai-${RUE_A}`;
const KEY = `${RUE_A}/aller-1.mp4`;
const BACK = `${RUE_A}/retour-1.mp4`;

/** La file du module Kotlin, et les envois que le serveur garde. */
function fakeUploader(server: ReturnType<typeof fakeServer>) {
  const queue = new Map<string, UploadJob>();
  const onServer = new Map<string, number>(); // chemin de l'envoi -> octets reçus
  let uploads: Uploads;
  let created = 0;
  const port = {
    jobs: [] as UploadJob[],
    cancelled: [] as string[],
    onServer,
    bytes: 0,
    queue,
    connect: (next: Uploads) => void (uploads = next),
    async enqueue(job: UploadJob) {
      port.jobs.push(job);
      queue.set(job.key, job);
    },
    async cancel(key: string) {
      port.cancelled.push(key);
      queue.delete(key);
    },
    active: async () => [...queue.keys()],
    /** Envoie jusqu'à `upTo` octets ; en deçà de la taille, la connexion coupe. */
    async run(key = KEY, { upTo = SIZE, isReceived = true } = {}) {
      const job = queue.get(key)!;
      const emit = async (event: UploadEvent) => {
        if (event.type === "finished" || event.type === "failed") queue.delete(key);
        await uploads.handle(event);
      };
      if (!server.online) return emit({ type: "failed", key, status: 0 });
      let path = job.url?.replace(server.address, "");
      if (path === undefined) {
        path = `/api/files/envoi-${++created}`;
        onServer.set(path, 0);
      } else if (!onServer.has(path)) return emit({ type: "failed", key, status: 404 });
      await emit({ type: "url", key, url: server.address + path });
      port.bytes += upTo - onServer.get(path)!;
      onServer.set(path, upTo);
      await emit({ type: "progress", key, sentBytes: upTo });
      if (upTo < SIZE) return emit({ type: "failed", key, status: 0 });
      onServer.delete(path);
      if (isReceived) receive(server, job);
      await emit({ type: "finished", key });
    },
  };
  return port;
}

function receive(server: ReturnType<typeof fakeServer>, job: UploadJob) {
  const essay = server.essays.get(`essai-${job.metadata.mission_id}`)!;
  essay.captures.push({
    direction: job.metadata.direction,
    position: Number(job.metadata.position),
    task_state: "queued",
  });
  if (essay.captures.length >= Number(job.metadata.segment_count)) essay.state = "computing";
}

const recording = (direction: Direction, position: number): Recording => {
  const stem = `${direction === "out" ? "aller" : "retour"}-${position + 1}`;
  return {
    direction,
    position,
    file: `${stem}.mp4`,
    gyroFile: `${stem}.gyro.csv`,
    durationMs: 40_000,
    sizeBytes: SIZE,
    recordedAt: "2026-12-30T10:00:00.000Z",
    latitude: 5.294,
    longitude: -3.95,
  };
};

/** Une rue réservée et filmée : autant de morceaux à l'aller et au retour. */
async function filmed({ pieces = 1, back = pieces, storage = fakeStorage(), server = fakeServer() } = {}) {
  const store = createStore(storage);
  store.setServer(SERVER);
  const files = fakeFiles();
  const api = () => createApi(store.get().server!, server.fetch);
  const uploader = fakeUploader(server);
  const uploads = createUploads({ store, api, uploader, files });
  uploader.connect(uploads);
  const missions = createMissions(store, api, files, uploads);
  await missions.reserve(RUE_A);
  const film = (direction: Direction, count: number) => {
    const videos = Array.from({ length: count }, (_, position) => recording(direction, position));
    store.setTake(RUE_A, direction, videos);
    for (const video of videos) {
      files.present.add(`${RUE_A}/${video.file}`);
      files.present.add(`${RUE_A}/${video.gyroFile}`);
    }
  };
  film("out", pieces);
  film("back", back);
  const state = (isOnline = true) => trackedMissions(store.get(), uploads.live(), isOnline)[0];
  const saved = () => store.find(RUE_A)!.recordings[0];
  return { server, storage, store, files, uploader, uploads, missions, state, saved, film };
}

test("le serveur répond : la vidéo part avec les champs du contrat, puis elle est effacée", async () => {
  const { server, store, files, uploader, uploads, state } = await filmed();
  server.online = false;
  await uploads.sync();
  assert.equal(uploader.jobs.length, 0);
  assert.equal(state(false).state, "waiting");
  assert.equal(state(false).canRefilm, true);

  server.online = true;
  await uploads.sync();

  const [job] = uploader.jobs;
  assert.equal(job.endpoint, `${SERVER}/api/files`);
  assert.equal(job.url, null);
  assert.equal(job.fileUri, `file:///videos/${KEY}`);
  assert.equal(job.title, "Rue des Manguiers");
  assert.deepEqual(job.metadata, {
    mission_id: RUE_A,
    reservation_token: "jeton-1111",
    direction: "out",
    position: "0",
    segment_count: "2",
    filename: "aller-1.mp4",
    filetype: "video/mp4",
    latitude: "5.294",
    longitude: "-3.95",
  });
  assert.equal(state().state, "sending");
  assert.equal(state().canRefilm, false);
  assert.deepEqual(
    [uploader.jobs[1].metadata.direction, uploader.jobs[1].metadata.filename],
    ["back", "retour-1.mp4"],
  );
  assert.equal(files.present.size, 4, "gardées tant que la réception n'est pas complète");

  await uploader.run();
  await uploader.run(BACK);

  assert.equal(files.present.size, 0);
  assert.equal(store.find(RUE_A), undefined, "la rue n'est plus à filmer");
  assert.deepEqual(state().state, "computing");
  assert.equal(state().totalBytes, 2 * SIZE);
});

test("coupure : la vidéo reste, et l'envoi reprend au même octet, sans rien renvoyer", async () => {
  const { files, uploader, uploads, state, saved } = await filmed();
  await uploads.sync();

  await uploader.run(KEY, { upTo: 25_000_000 });
  await uploader.run(BACK, { upTo: 0 }); // la coupure arrête aussi le retour

  assert.equal(state().state, "paused");
  assert.equal(state().sentBytes, 25_000_000);
  assert.equal(files.present.size, 4);
  assert.equal(uploader.jobs.length, 2, "pas de nouvel essai avant le prochain tour");
  const url = saved().upload!.url;
  assert.equal(url, `${SERVER}/api/files/envoi-1`);

  await uploads.sync();
  assert.equal(uploader.jobs[2].url, url);
  await uploader.run();

  assert.equal(uploader.bytes, SIZE, "aucun octet envoyé deux fois");
  assert.equal(files.present.size, 2, "le retour attend son tour");
});

test("l'état de l'envoi survit à un redémarrage de l'application", async () => {
  const first = await filmed();
  await first.uploads.sync();
  await first.uploader.run(KEY, { upTo: 10_000_000 });

  const store = createStore(first.storage);
  const [tracked] = trackedMissions(store.get(), { active: new Set(), sentBytes: {} }, true);

  assert.equal(tracked.state, "paused");
  assert.equal(tracked.sentBytes, 10_000_000);
});

test("le serveur a changé d'adresse : seul le chemin de l'envoi est repris", async () => {
  const { server, store, uploader, uploads } = await filmed();
  await uploads.sync();
  await uploader.run(KEY, { upTo: 1_000 });

  server.address = "http://10.0.0.7:8000";
  store.setServer(server.address);
  await uploads.sync();

  const again = uploader.jobs.findLast((job) => job.key === KEY)!;
  assert.equal(again.url, "http://10.0.0.7:8000/api/files/envoi-1");
  assert.equal(again.endpoint, "http://10.0.0.7:8000/api/files");
});

test("envoi terminé mais non reçu : la vidéo reste, l'envoi est recréé au tour suivant", async () => {
  const { files, uploader, uploads, saved } = await filmed();
  await uploads.sync();

  await uploader.run(KEY, { isReceived: false });

  assert.equal(files.present.size, 4);
  assert.equal(saved().upload!.url, null);
  assert.equal(uploader.jobs.length, 2);
  await uploads.sync();
  assert.equal(uploader.jobs.length, 3);
  assert.deepEqual([uploader.jobs[2].key, uploader.jobs[2].url], [KEY, null]);
});

test("le serveur ne connaît plus l'envoi : il est recréé aussitôt", async () => {
  const { files, uploader, uploads } = await filmed();
  await uploads.sync();
  await uploader.run(KEY, { upTo: 5_000_000 });
  uploader.onServer.clear();
  await uploads.sync();

  await uploader.run();

  assert.equal(uploader.jobs.length, 4);
  assert.deepEqual([uploader.jobs[3].key, uploader.jobs[3].url], [KEY, null]);
  await uploader.run();
  await uploader.run(BACK);
  assert.equal(files.present.size, 0);
});

test("envoi inconnu parce que déjà reçu : rien n'est renvoyé, la vidéo est effacée", async () => {
  const { server, files, uploader, uploads, state } = await filmed();
  await uploads.sync();
  await uploader.run(KEY, { upTo: 5_000_000 });
  await uploads.sync();
  receive(server, uploader.jobs[0]); // la dernière réponse s'était perdue
  uploader.onServer.clear();

  await uploader.run();

  assert.equal(uploader.jobs.length, 3, "rien n'est recréé pour l'aller");
  assert.equal(files.present.size, 2);
  await uploader.run(BACK);
  assert.equal(state().state, "computing");
});

test("la réservation n'est plus reconnue : la vidéo reste dans le téléphone", async () => {
  const { server, files, uploader, uploads, state } = await filmed();
  server.essays.delete(ESSAY);

  await uploads.sync();

  assert.equal(uploader.jobs.length, 0);
  assert.equal(state().state, "lost");
  assert.equal(files.present.size, 4);
});

test("une réponse qui n'est pas celle de Vialo n'efface rien", async () => {
  const { server, files, uploader, uploads, state } = await filmed();
  await uploads.sync();
  Object.assign(server.essays.get(ESSAY)!, { state: "ok", captures: [{ direction: "out", position: 0 }] });

  await uploads.sync();

  assert.equal(files.present.size, 4);
  assert.equal(state().state, "sending");
  assert.equal(uploader.jobs.length, 2);
});

test("vidéo refusée : la raison reste, et la rue peut être réservée à nouveau", async () => {
  const { server, store, files, uploader, uploads, missions, state } = await filmed();
  await uploads.sync();
  receive(server, uploader.jobs[0]);
  receive(server, uploader.jobs[1]);
  Object.assign(server.essays.get(ESSAY)!, {
    state: "rejected",
    rejection: { code: "video_too_long", message: "Trop longue." },
  });
  server.missions.get(RUE_A)!.token = null;

  await uploads.sync();

  assert.equal(state().state, "rejected");
  assert.equal(state().rejection, "video_too_long");
  assert.equal(files.present.size, 0, "le serveur l'a reçue entière");
  await missions.reserve(RUE_A);
  assert.deepEqual(store.get().sent, []);
  assert.deepEqual(store.find(RUE_A)!.recordings, []);
});

test("en calcul, puis interrompue, puis faite", async () => {
  const { server, uploader, uploads, state } = await filmed();
  await uploads.sync();
  await uploader.run();
  await uploader.run(BACK);
  const essay = server.essays.get(ESSAY)!;

  essay.captures[0].task_state = "failed";
  await uploads.sync();
  assert.equal(state().state, "interrupted");

  essay.captures[0].task_state = "running";
  await uploads.sync();
  assert.equal(state().state, "computing");

  essay.state = "done";
  await uploads.sync();
  assert.equal(state().state, "done");
  const calls = server.calls.length;
  await uploads.sync();
  assert.equal(server.calls.length, calls, "une rue faite ne se redemande plus");
});

test("plusieurs morceaux : la rue reste en envoi tant qu'il en manque", async () => {
  const { store, files, uploader, uploads } = await filmed({ pieces: 2, back: 1 });
  await uploads.sync();
  assert.deepEqual(uploader.jobs.map((job) => job.metadata.segment_count), ["3", "3", "3"]);

  await uploader.run(KEY);

  assert.equal(store.find(RUE_A)!.recordings[0].upload!.isReceived, true);
  assert.equal(files.present.has(KEY), false);
  assert.equal(files.present.size, 4);
  await uploader.run(`${RUE_A}/aller-2.mp4`);
  assert.ok(store.find(RUE_A), "il manque le retour");
  await uploader.run(BACK);
  assert.equal(store.find(RUE_A), undefined);
  assert.equal(files.present.size, 0);
});

test("un morceau refusé : les morceaux pas encore partis ne restent pas dans le téléphone", async () => {
  const { server, store, files, uploader, uploads, state } = await filmed({ pieces: 2, back: 1 });
  await uploads.sync();
  receive(server, uploader.jobs[0]);
  Object.assign(server.essays.get(ESSAY)!, {
    state: "rejected",
    rejection: { code: "video_too_long", message: "Trop longue." },
  });

  await uploads.sync();

  assert.equal(state().state, "rejected");
  assert.equal(store.find(RUE_A), undefined);
  assert.equal(files.present.size, 0);
  assert.deepEqual(uploader.cancelled, [`${RUE_A}/aller-2.mp4`, BACK]);
});

test("rien ne part de la rue que la caméra refilme", async () => {
  const { uploader, uploads } = await filmed();
  const release = uploads.hold(RUE_A);
  await uploads.sync();
  assert.equal(uploader.jobs.length, 0);
  release();
  await uploads.sync();
  assert.equal(uploader.jobs.length, 2);
});

test("application relancée pendant un envoi : il n'est pas remis en file", async () => {
  const { uploader, uploads } = await filmed();
  await uploads.sync();
  await uploads.sync();
  await Promise.all([uploads.sync(), uploads.sync()]);
  assert.equal(uploader.jobs.length, 2);
});

test("abandon pendant l'envoi : l'envoi s'arrête et la vidéo est effacée", async () => {
  const { server, files, uploader, uploads, missions } = await filmed();
  await uploads.sync();

  await missions.abandon(RUE_A);

  assert.deepEqual(uploader.cancelled, [KEY, BACK]);
  assert.equal(server.isFree(RUE_A), true);
  assert.equal(files.present.size, 0);
});

test("abandon alors que la vidéo vient d'arriver : la rue est gardée et passe en calcul", async () => {
  const { server, store, uploader, uploads, missions, state } = await filmed();
  await uploads.sync();
  receive(server, uploader.jobs[0]);
  receive(server, uploader.jobs[1]);
  server.missions.get(RUE_A)!.token = null; // le faux serveur répond alors 409

  await assert.rejects(missions.abandon(RUE_A));
  assert.ok(store.find(RUE_A));

  await uploads.sync();
  assert.equal(state().state, "computing");
});

test("rien ne part avant que le retour soit filmé", async () => {
  const { server, store, uploader, uploads, film } = await filmed({ back: 0 });
  const calls = server.calls.length;

  await uploads.sync();

  assert.equal(uploader.jobs.length, 0);
  assert.equal(server.calls.length, calls);
  assert.deepEqual(trackedMissions(store.get(), uploads.live(), true), [], "la rue reste à finir");

  film("back", 1);
  await uploads.sync();
  assert.deepEqual(
    uploader.jobs.map((job) => [job.metadata.direction, job.metadata.segment_count]),
    [["out", "2"], ["back", "2"]],
  );
});

test("sans rue filmée, rien n'est demandé au serveur", async () => {
  const { server, store, uploads, missions } = await filmed({ pieces: 0 });
  await missions.reserve(RUE_B);
  const calls = server.calls.length;

  await uploads.sync();

  assert.equal(server.calls.length, calls);
  assert.deepEqual(trackedMissions(store.get(), uploads.live(), true), []);
});
