import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { createApi } from "../src/logic/api.ts";
import {
  type Capabilities,
  chooseSettings,
  createFilming,
  MAX_SEGMENT_MS,
  SHORT_EXPOSURE_NS,
} from "../src/logic/filming.ts";
import { createMissions } from "../src/logic/missions.ts";
import { createStore } from "../src/logic/store.ts";
import { fakeCamera, fakeFiles, fakeServer, fakeStorage, RUE_A, SERVER } from "./fakes.ts";

const FULL: Capabilities = {
  exposureNs: { min: 100_000, max: 100_000_000 },
  iso: { min: 50, max: 3200 },
  videoStabilizationOff: true,
  opticalStabilizationOff: true,
  gyroscope: true,
};
const NONE: Capabilities = {
  exposureNs: null,
  iso: null,
  videoStabilizationOff: false,
  opticalStabilizationOff: false,
  gyroscope: false,
};

async function reserved(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000 });
  const server = fakeServer();
  const storage = fakeStorage();
  const store = createStore(storage);
  const files = fakeFiles();
  const missions = createMissions(store, () => createApi(SERVER, server.fetch), files);
  await missions.reserve(RUE_A);
  const camera = fakeCamera(files);
  const session = createFilming({ missionId: RUE_A, camera, files, store });
  camera.onFinished = session.finished;
  return { server, storage, store, files, camera, session };
}

test("Wi-Fi coupé après la réservation : la vidéo est filmée et gardée avec sa mission", async (t) => {
  const { server, storage, files, session } = await reserved(t);
  server.online = false;
  const calls = server.calls.length;

  await session.record(FULL, { exposureNs: 8_000_000, iso: 100 });
  assert.equal(session.get().phase, "recording");
  t.mock.timers.tick(20_000);
  await session.stop();

  assert.equal(server.calls.length, calls, "le tournage ne joint pas le serveur");
  assert.equal(session.get().phase, "saved");
  const kept = createStore(storage).find(RUE_A)!;
  assert.equal(kept.token, "jeton-1111");
  assert.equal(kept.recordings.length, 1);
  assert.equal(kept.recordings[0].durationMs, 20_000);
  assert.equal(kept.recordings[0].direction, "out");
  assert.ok(files.present.has(`${RUE_A}/${kept.recordings[0].file}`));
  assert.ok(files.present.has(`${RUE_A}/${kept.recordings[0].gyroFile}`));
});

test("laissé 90 secondes, l'enregistrement s'arrête à 60 au plus", async (t) => {
  const { store, camera, session } = await reserved(t);
  await session.record(FULL, null);
  assert.ok(camera.options!.maxDurationMs <= MAX_SEGMENT_MS, "la caméra reçoit la limite");
  for (let second = 0; second < 90; second++) t.mock.timers.tick(1_000);
  assert.equal(session.get().phase, "saved");
  const [recording] = store.find(RUE_A)!.recordings;
  assert.ok(recording.durationMs <= 60_000 && recording.durationMs > 58_000);
});

test("refilmer remplace la vidéo, sans perdre l'ancienne avant la nouvelle", async (t) => {
  const { store, files, camera, session } = await reserved(t);
  await session.record(NONE, null);
  t.mock.timers.tick(10_000);
  await session.stop();
  const first = store.find(RUE_A)!.recordings[0].file;

  const again = createFilming({ missionId: RUE_A, camera, files, store });
  camera.onFinished = again.finished;
  await again.record(NONE, null);
  assert.ok(files.present.has(`${RUE_A}/${first}`), "gardée pendant le tournage");
  t.mock.timers.tick(5_000);
  await again.stop();

  assert.equal(store.find(RUE_A)!.recordings.length, 1);
  assert.deepEqual([...files.present], [`${RUE_A}/${store.find(RUE_A)!.recordings[0].file}`]);
});

test("une caméra en panne ne garde aucun fichier et la rue reste réservée", async (t) => {
  const { store, files, camera, session } = await reserved(t);
  await session.record(FULL, null);
  camera.onFinished({ durationMs: 0, sizeBytes: 0, reason: "interrupted", gyroscope: true });
  assert.equal(session.get().phase, "failed");
  assert.equal(files.present.size, 0);
  assert.deepEqual(store.find(RUE_A)!.recordings, []);
  // Et l'on peut recommencer.
  await session.record(FULL, null);
  assert.equal(session.get().phase, "recording");
});

test("sur un téléphone complet : pose courte, sans stabilisation, avec le gyroscope", async (t) => {
  const { camera, session } = await reserved(t);
  await session.record(FULL, { exposureNs: 16_000_000, iso: 100 });
  const options = camera.options!;
  assert.equal(options.exposureNs, SHORT_EXPOSURE_NS);
  assert.equal(options.iso, 800, "8 fois moins de temps, 8 fois plus de sensibilité");
  assert.equal(options.videoStabilizationOff, true);
  assert.equal(options.opticalStabilizationOff, true);
  assert.match(options.gyroUri!, /\.gyro\.csv$/);
});

test("sans ces capacités : tournage automatique, sans erreur", async (t) => {
  for (const capabilities of [NONE, null]) {
    t.mock.timers.reset();
    const { camera, session, store } = await reserved(t);
    await session.record(capabilities, { exposureNs: 16_000_000, iso: 100 });
    assert.equal(camera.options!.exposureNs, null);
    assert.equal(camera.options!.iso, null);
    assert.equal(camera.options!.gyroUri, null);
    t.mock.timers.tick(8_000);
    await session.stop();
    assert.equal(store.find(RUE_A)!.recordings[0].gyroFile, null);
  }
});

test("la position du point A est gardée avec la vidéo, quand le téléphone la donne", async (t) => {
  const { store, files, camera } = await reserved(t);
  let fix: { latitude: number; longitude: number } | null = { latitude: 5.294, longitude: -3.95 };
  const session = createFilming({ missionId: RUE_A, camera, files, store, place: () => fix });
  camera.onFinished = session.finished;

  await session.record(NONE, null);
  fix = { latitude: 5.295, longitude: -3.949 };
  t.mock.timers.tick(10_000);
  await session.stop();

  const [recording] = store.find(RUE_A)!.recordings;
  assert.deepEqual([recording.latitude, recording.longitude], [5.294, -3.95]);
});

test("sans position, la vidéo est gardée sans latitude ni longitude", async (t) => {
  const { store, camera, session } = await reserved(t);
  await session.record(NONE, null);
  t.mock.timers.tick(10_000);
  await session.stop();
  assert.equal(camera.options !== null, true);
  assert.equal("latitude" in store.find(RUE_A)!.recordings[0], false);
});

test("la pose reste dans les bornes de la caméra", () => {
  // Pénombre : la sensibilité maximale ne suffit pas, la pose s'allonge.
  const dark = chooseSettings(FULL, { exposureNs: 33_000_000, iso: 1600 });
  assert.deepEqual([dark.exposureNs, dark.iso], [16_500_000, 3200]);
  // Plein soleil : la caméra posait déjà plus court, rien n'est allongé.
  const bright = chooseSettings(FULL, { exposureNs: 500_000, iso: 50 });
  assert.deepEqual([bright.exposureNs, bright.iso], [500_000, 50]);
  // Aucune mesure reçue : automatique.
  assert.equal(chooseSettings(FULL, null).exposureNs, null);
});
