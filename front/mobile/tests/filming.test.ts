import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { createApi } from "../src/logic/api.ts";
import {
  type Capabilities,
  chooseSettings,
  createFilming,
  FIX_LOST_MS,
  type FilmingSession,
  GYRO_LOST_MS,
  MAX_TAKE_MS,
  SHORT_EXPOSURE_NS,
  WARNING_MS,
  TURN_MAX_MS,
} from "../src/logic/filming.ts";
import { nextTake, toFilm, videoDuration } from "../src/logic/format.ts";
import { createMissions } from "../src/logic/missions.ts";
import { createStore } from "../src/logic/store.ts";
import { fakeCamera, fakeFiles, fakeServer, fakeSplitter, fakeStorage, RUE_A, SERVER, signIn } from "./fakes.ts";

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
  const store = signIn(createStore(storage));
  const files = fakeFiles();
  const missions = createMissions(store, () => createApi(SERVER, server.fetch), files);
  await missions.reserve(RUE_A);
  const camera = fakeCamera(files);
  const splitter = fakeSplitter(files);
  const deps = { missionId: RUE_A, direction: "out" as const, camera, splitter, files, store };
  const session = createFilming(deps);
  camera.onFinished = session.finished;
  /** Passe le tour du départ, marche, puis s'arrête sans le tour de l'arrivée. */
  async function walk(ms: number, filming: FilmingSession = session) {
    await filming.endTurn();
    t.mock.timers.tick(ms);
    splitter.durationMs = ms;
    await filming.stop();
  }
  const kept = () => store.find(RUE_A)!.recordings;
  return { server, storage, store, files, camera, splitter, session, deps, walk, kept };
}

test("Wi-Fi coupé après la réservation : la vidéo est filmée et gardée avec sa mission", async (t) => {
  const { server, storage, files, session, walk } = await reserved(t);
  server.online = false;
  const calls = server.calls.length;

  await session.record(FULL, { exposureNs: 8_000_000, iso: 100 });
  assert.equal(session.get().phase, "recording");
  await walk(20_000);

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

test("un sens dure 30 minutes au plus : la caméra s'arrête et garde la vidéo", async (t) => {
  const { camera, splitter, session, kept } = await reserved(t);
  splitter.durationMs = MAX_TAKE_MS + 200;
  await session.record(FULL, null);
  assert.equal(camera.options!.maxDurationMs, MAX_TAKE_MS);
  await session.endTurn();
  await new Promise<void>((done) => {
    session.subscribe(() => session.get().phase === "saved" && done());
    t.mock.timers.tick(MAX_TAKE_MS + 200);
  });
  assert.equal(kept().length, 45);
});

test("un tournage long est gardé en morceaux de 40 secondes, et la vidéo entière est effacée", async (t) => {
  const { files, splitter, session, walk, kept } = await reserved(t);
  await session.record(FULL, null);
  await walk(185_000);

  assert.deepEqual(splitter.cuts, [40_000, 80_000, 120_000, 160_000]);
  assert.deepEqual(kept().map((r) => [r.position, r.durationMs]), [
    [0, 40_000],
    [1, 40_000],
    [2, 40_000],
    [3, 40_000],
    [4, 25_000],
  ]);
  // Le gyroscope de tout le sens suit le premier morceau.
  assert.deepEqual(kept().map((r) => r.gyroFile !== null), [true, false, false, false, false]);
  const expected = [...kept().map((r) => r.file), kept()[0].gyroFile!].map((name) => `${RUE_A}/${name}`);
  assert.deepEqual([...files.present].sort(), expected.sort());
  const saved = session.get();
  assert.equal(saved.phase === "saved" && saved.durationMs, 185_000);
});

test("moins de 20 secondes de marche : à refilmer, et l'ancienne vidéo reste", async (t) => {
  const { files, deps, camera, session, walk, kept } = await reserved(t);
  await session.record(NONE, null);
  await walk(30_000);
  const before = [...files.present];

  const again = createFilming(deps);
  camera.onFinished = again.finished;
  await again.record(NONE, null);
  await walk(15_000, again);

  assert.equal(again.get().phase, "tooShort");
  assert.deepEqual([...files.present], before);
  assert.equal(kept()[0].durationMs, 30_000);
});

test("un tour sur soi sans marche n'est pas gardé", async (t) => {
  const { files, session, kept } = await reserved(t);
  await session.record(FULL, null);
  t.mock.timers.tick(5_000);
  await session.stop(); // retour d'Android pendant le tour du départ
  assert.equal(session.get().phase, "tooShort");
  assert.equal(files.present.size, 0);
  assert.deepEqual(kept(), []);
});

test("un tour est demandé au départ et à l'arrivée, et peut se passer", async (t) => {
  const { session } = await reserved(t);
  const turn = () => {
    const state = session.get();
    return state.phase === "recording" ? state.turn : state.phase;
  };
  await session.record(FULL, null);
  assert.equal(turn(), "start");
  await session.endTurn();
  assert.equal(turn(), null);
  t.mock.timers.tick(30_000);
  session.finish();
  assert.equal(turn(), "end", "la caméra tourne encore");
  await session.endTurn();
  assert.equal(turn(), "saved");
});

test("sans rien toucher, un tour s'arrête au bout de 18 secondes", async (t) => {
  const { session, camera } = await reserved(t);
  await session.record(NONE, null);
  t.mock.timers.tick(TURN_MAX_MS);
  const walking = session.get();
  assert.equal(walking.phase === "recording" && walking.turn, null);
  t.mock.timers.tick(30_000);
  let result: unknown;
  camera.onFinished = (value) => (result = session.finished(value));
  session.finish();
  t.mock.timers.tick(TURN_MAX_MS);
  await result;
  assert.equal(session.get().phase, "saved");
});

test("avec le gyroscope, le tour s'arrête à 360 degrés, dans un sens ou dans l'autre", async (t) => {
  const { session } = await reserved(t);
  await session.record(FULL, null);
  session.turned(-212);
  const turning = session.get();
  assert.equal(turning.phase === "recording" && turning.degrees, 212);
  session.turned(-361);
  const walking = session.get();
  assert.equal(walking.phase === "recording" && walking.turn, null);

  // Au retour du tour d'arrivée, l'angle repart de zéro.
  session.turned(-350);
  t.mock.timers.tick(30_000);
  session.finish();
  session.turned(-260);
  const end = session.get();
  assert.equal(end.phase === "recording" && end.degrees, 90);
});

test("un tour de 15 secondes à l'arrivée, juste après une coupure, reste avec la marche", async (t) => {
  const { splitter, session, kept } = await reserved(t);
  await session.record(NONE, null);
  await session.endTurn();
  t.mock.timers.tick(81_000);
  session.finish();
  t.mock.timers.tick(15_000);
  splitter.durationMs = 96_000;
  await session.endTurn();
  assert.deepEqual(kept().map((r) => r.durationMs), [40_000, 56_000]);
});

test("une découpe qui échoue garde la vidéo entière, et se recommence", async (t) => {
  const { files, splitter, session, walk, kept } = await reserved(t);
  splitter.broken = true;
  await session.record(NONE, null);
  await walk(99_000);

  assert.equal(session.get().phase, "uncut");
  assert.deepEqual(kept(), []);
  assert.equal(files.present.size, 1, "la vidéo entière, sans morceau à moitié écrit");

  session.failed(); // une panne tardive de la caméra n'efface pas la vidéo écrite
  assert.equal(files.present.size, 1);

  splitter.broken = false;
  await session.retry();
  assert.equal(session.get().phase, "saved");
  assert.deepEqual(kept().map((r) => r.durationMs), [40_000, 59_000]);
  assert.equal(files.present.size, 2);
});

test("refilmer remplace tous les morceaux, sans perdre les anciens avant les nouveaux", async (t) => {
  const { files, deps, camera, session, walk, kept } = await reserved(t);
  await session.record(NONE, null);
  await walk(130_000);
  const first = [...files.present];
  assert.equal(first.length, 3);

  const again = createFilming(deps);
  camera.onFinished = again.finished;
  await again.record(NONE, null);
  assert.ok(first.every((file) => files.present.has(file)), "gardés pendant le tournage");
  await walk(30_000, again);

  assert.equal(kept().length, 1);
  assert.deepEqual([...files.present], [`${RUE_A}/${kept()[0].file}`]);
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
    await session.endTurn();
    t.mock.timers.tick(30_000);
    await session.stop();
    assert.equal(store.find(RUE_A)!.recordings[0].gyroFile, null);
  }
});

test("la position du point A est gardée avec la vidéo, quand le téléphone la donne", async (t) => {
  const { store, camera, deps, walk } = await reserved(t);
  let fix: { latitude: number; longitude: number } | null = { latitude: 5.294, longitude: -3.95 };
  const session = createFilming({ ...deps, place: () => fix });
  camera.onFinished = session.finished;

  await session.record(NONE, null);
  fix = { latitude: 5.295, longitude: -3.949 };
  await walk(30_000, session);

  const [recording] = store.find(RUE_A)!.recordings;
  assert.deepEqual([recording.latitude, recording.longitude], [5.294, -3.95]);
});

test("sans position, la vidéo est gardée sans latitude ni longitude", async (t) => {
  const { store, camera, session, walk } = await reserved(t);
  await session.record(NONE, null);
  await walk(30_000);
  assert.equal(camera.options !== null, true);
  assert.equal("latitude" in store.find(RUE_A)!.recordings[0], false);
});

test("après l'aller, le retour : gardé à part, et la rue n'est plus à filmer", async (t) => {
  const { store, files, deps, camera, session, walk, kept } = await reserved(t);
  const mission = () => store.find(RUE_A)!;
  assert.equal(nextTake(mission()), "out");
  await session.record(NONE, null);
  await walk(30_000);
  assert.equal(nextTake(mission()), "back");
  assert.equal(toFilm(store.get().held), 1, "toujours à finir");

  const back = createFilming({ ...deps, direction: "back" });
  camera.onFinished = back.finished;
  await back.record(NONE, null);
  await walk(50_000, back);

  assert.equal(nextTake(mission()), null);
  assert.equal(toFilm(store.get().held), 0);
  assert.deepEqual(kept().map((r) => [r.direction, r.position, r.durationMs]), [
    ["out", 0, 30_000],
    ["back", 0, 50_000],
  ]);
  assert.match(kept()[1].file, /^retour-/);
  assert.deepEqual([...files.present].sort(), kept().map((r) => `${RUE_A}/${r.file}`).sort());

  // Refaire le retour ne touche pas à l'aller.
  const again = createFilming({ ...deps, direction: "back" });
  camera.onFinished = again.finished;
  await again.record(NONE, null);
  await walk(25_000, again);
  assert.deepEqual(kept().map((r) => [r.direction, r.durationMs]), [["out", 30_000], ["back", 25_000]]);
  assert.equal(files.present.size, 2);
});

test("limite de 3 minutes : annonce 2 minutes avant, puis arrêt et vidéo gardée", async (t) => {
  const { files, splitter, deps, camera, kept } = await reserved(t);
  const session = createFilming({ ...deps, maxTakeMs: 180_000 });
  camera.onFinished = session.finished;
  const isNear = () => {
    const state = session.get();
    return state.phase === "recording" && state.isNearLimit;
  };
  splitter.durationMs = 180_200;
  await session.record(NONE, null);
  assert.equal(camera.options!.maxDurationMs, 180_000);
  await session.endTurn();
  t.mock.timers.tick(180_000 - WARNING_MS - 1);
  assert.equal(isNear(), false);
  t.mock.timers.tick(1);
  assert.equal(isNear(), true);

  await new Promise<void>((done) => {
    session.subscribe(() => session.get().phase === "saved" && done());
    t.mock.timers.tick(WARNING_MS + 200);
  });

  const saved = session.get();
  assert.equal(saved.phase === "saved" && saved.reason, "limit");
  assert.deepEqual(kept().map((r) => r.durationMs), [40_000, 40_000, 40_000, 40_000, 20_200]);
  assert.equal(files.present.size, 5);
});

test("l'annonce de la limite reste pendant le tour de l'arrivée, et un arrêt avant ne l'est pas", async (t) => {
  const { deps, camera } = await reserved(t);
  const session = createFilming({ ...deps, maxTakeMs: 180_000 });
  camera.onFinished = session.finished;
  await session.record(NONE, null);
  await session.endTurn();
  t.mock.timers.tick(70_000);
  session.finish();
  const turning = session.get();
  assert.equal(turning.phase === "recording" && turning.isNearLimit, true);
  await session.stop();
  const saved = session.get();
  assert.equal(saved.phase, "saved");
  assert.equal(saved.phase === "saved" && saved.reason, "stopped");
});

/** À `north` mètres au nord du départ. */
const fix = (north: number, accuracyM = 8) => ({
  latitude: 5.294 + north / 111_195,
  longitude: -3.95,
  accuracyM,
  timeMs: Date.now(),
});
const metresOf = (session: FilmingSession) => {
  const state = session.get();
  if (state.phase !== "recording") return state.phase;
  return state.metres === null ? null : Math.round(state.metres);
};

test("la distance se compte pendant la marche, depuis la position du départ", async (t) => {
  const { session } = await reserved(t);
  await session.record(FULL, null);
  session.located(fix(0));
  assert.equal(metresOf(session), null, "pendant le tour, pas de distance");
  await session.endTurn();
  assert.equal(metresOf(session), 0);
  for (let metres = 6; metres <= 24; metres += 6) {
    t.mock.timers.tick(5_000);
    session.located(fix(metres));
  }
  assert.equal(metresOf(session), 24);
});

test("GPS absent, imprécis ou perdu : la mesure est cachée et l'on filme toujours", async (t) => {
  const { session, walk, kept } = await reserved(t);
  await session.record(FULL, null);
  await session.endTurn();
  assert.equal(metresOf(session), null, "absent ou refusé");

  session.located(fix(0));
  t.mock.timers.tick(5_000);
  session.located(fix(10));
  assert.equal(metresOf(session), 10);
  session.located(fix(11, 500));
  assert.equal(metresOf(session), null, "imprécis, ou autorisation approximative");
  t.mock.timers.tick(5_000);
  session.located(fix(20));
  assert.equal(metresOf(session), 20);
  t.mock.timers.tick(FIX_LOST_MS);
  assert.equal(metresOf(session), null, "plus de signal");
  assert.equal(session.get().phase, "recording");

  await walk(20_000);
  assert.equal(session.get().phase, "saved");
  assert.equal(kept().length, 1);
});

test("un gyroscope annoncé mais muet : ni anneau ni degrés, et le tour se passe", async (t) => {
  const { session } = await reserved(t);
  const degrees = () => {
    const state = session.get();
    return state.phase === "recording" ? state.degrees : state.phase;
  };
  await session.record(FULL, null);
  assert.equal(degrees(), null);
  session.turned(40);
  assert.equal(degrees(), 40);
  t.mock.timers.tick(GYRO_LOST_MS);
  assert.equal(degrees(), null);
  await session.endTurn();
  const walking = session.get();
  assert.equal(walking.phase === "recording" && walking.turn, null);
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

test("un téléphone plein au moment de garder la vidéo : l'écran ne reste pas bloqué", async (t) => {
  const { storage, files, session, walk, kept } = await reserved(t);
  await session.record(NONE, null);
  storage.broken = true;
  await walk(30_000);

  assert.deepEqual(session.get(), { phase: "uncut", isNoted: false });
  assert.deepEqual(kept(), []);
  assert.equal(files.present.size, 1, "la vidéo est encore là");

  storage.broken = false;
  await session.retry();
  assert.equal(session.get().phase, "saved");
  assert.equal(kept().length, 1);
  assert.equal(createStore(storage).find(RUE_A)!.uncut, undefined);
});

test("une découpe ratée se reprend après avoir quitté l'écran et fermé l'application", async (t) => {
  const { storage, files, splitter, camera, deps, walk } = await reserved(t);
  const session = createFilming({ ...deps, place: () => ({ latitude: 5.294, longitude: -3.95 }) });
  camera.onFinished = session.finished;
  splitter.broken = true;
  await session.record(FULL, null);
  await walk(99_000, session);
  assert.deepEqual(session.get(), { phase: "uncut", isNoted: true });
  const video = [...files.present];

  // Au lancement suivant, une mémoire et une session neuves.
  const store = createStore(storage);
  const mission = () => store.find(RUE_A)!;
  assert.equal(nextTake(mission()), "out", "l'aller reste à finir");
  assert.equal(toFilm(store.get().held), 1);
  const resumed = createFilming({ ...deps, store });
  assert.deepEqual(resumed.get(), { phase: "uncut", isNoted: true });
  await resumed.record(FULL, null);
  assert.deepEqual([...files.present], video, "rien ne s'efface tant qu'elle attend");

  splitter.broken = false;
  await resumed.retry();
  assert.equal(resumed.get().phase, "saved");
  assert.deepEqual(mission().recordings.map((r) => r.durationMs), [40_000, 59_000]);
  assert.equal(mission().recordings[0].latitude, 5.294);
  assert.notEqual(mission().recordings[0].gyroFile, null);
  assert.equal(mission().uncut, undefined);
  assert.equal(nextTake(mission()), "back");
  assert.equal(files.present.size, 3, "les deux morceaux et le gyroscope");
});

test("l'application tuée pendant la découpe : la prise est déjà notée", async (t) => {
  const { storage, splitter, session, walk } = await reserved(t);
  let isSplitting = () => {};
  const splitting = new Promise<void>((done) => (isSplitting = done));
  splitter.split = () => {
    isSplitting();
    return new Promise(() => {});
  };
  await session.record(NONE, null);
  void walk(99_000);
  await splitting;
  assert.equal(createStore(storage).find(RUE_A)!.uncut?.walk.durationMs, 99_000);
});

test("la vidéo qui ne se découpe pas peut s'effacer, puis se refilmer", async (t) => {
  const { storage, files, splitter, session, walk, kept } = await reserved(t);
  splitter.broken = true;
  await session.record(FULL, null);
  await walk(99_000);

  session.drop();
  assert.equal(session.get().phase, "ready");
  assert.equal(files.present.size, 0);
  assert.equal(createStore(storage).find(RUE_A)!.uncut, undefined);
  assert.deepEqual(kept(), []);
});

test("un retour refilmé qui attend sa découpe retient l'ancien, qui ne part pas", async (t) => {
  const { store, splitter, deps, camera, session, walk } = await reserved(t);
  await session.record(NONE, null);
  await walk(30_000);
  const back = createFilming({ ...deps, direction: "back" });
  camera.onFinished = back.finished;
  await back.record(NONE, null);
  await walk(30_000, back);
  assert.equal(nextTake(store.find(RUE_A)!), null);

  const again = createFilming({ ...deps, direction: "back" });
  camera.onFinished = again.finished;
  splitter.broken = true;
  await again.record(NONE, null);
  await walk(99_000, again);

  assert.equal(nextTake(store.find(RUE_A)!), "back", "ni envoi ni « filmée des deux côtés »");
  assert.equal(videoDuration(store.find(RUE_A)!), 30_000 + 30_000 + 99_000, "tout s'efface à l'abandon");
  assert.equal(createFilming(deps).get().phase, "ready", "l'aller n'est pas concerné");
});
