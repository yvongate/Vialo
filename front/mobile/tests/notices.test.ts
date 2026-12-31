/** E08-REQ-11 à 13 : proposer les notifications une fois, annoncer chaque résultat une fois, ouvrir
 * la bonne rue. Le téléphone est remplacé : ses notifications, son réveil et son envoyeur. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { isVisit, visitUrl } from "../src/logic/address.ts";
import { createApi } from "../src/logic/api.ts";
import { createMissions } from "../src/logic/missions.ts";
import { openOver, showTab } from "../src/logic/navigation.ts";
import {
  createNotices,
  type Notification,
  noticeWords,
  openNotice,
  parseNoticeData,
  type Permission,
  shouldOffer,
} from "../src/logic/notices.ts";
import { createStore } from "../src/logic/store.ts";
import { trackedMissions } from "../src/logic/tracking.ts";
import type { Direction } from "../src/logic/types.ts";
import { createUploads, type UploadJob } from "../src/logic/uploads.ts";
import { TEXTS } from "../src/ui/texts.ts";
import { fakeFiles, fakeServer, fakeStorage, RUE_A, RUE_B, signIn } from "./fakes.ts";

/** Ce qu'Android et le téléphone font des annonces. */
function fakePhone() {
  const phone = {
    shown: [] as Notification[],
    /** Ce qu'Android répond à la question, et ce qu'il permet ensuite. */
    answer: "granted" as Permission,
    isAllowed: false,
    questions: 0,
    isWatching: false,
    isBroken: false,
    port: {
      isAllowed: async () => phone.isAllowed,
      async request() {
        phone.questions++;
        phone.isAllowed = phone.answer === "granted";
        return phone.answer;
      },
      async show(notification: Notification) {
        if (phone.isBroken) throw new Error("Android refuse");
        phone.shown.push(notification);
      },
    },
    watcher: {
      start: async () => void (phone.isWatching = true),
      stop: async () => void (phone.isWatching = false),
    },
  };
  return phone;
}

const world = () => ({ server: fakeServer(), storage: fakeStorage(), files: fakeFiles(), phone: fakePhone() });

/** Un lancement de l'application, ou le réveil en arrière-plan quand elle est fermée : tout est
 * relu de la mémoire du téléphone. */
function launch({ server, storage, files, phone }: ReturnType<typeof world>) {
  const store = createStore(storage);
  const api = () => createApi(store.get().server!, server.fetch);
  const jobs: UploadJob[] = [];
  const uploader = {
    enqueue: async (job: UploadJob) => void jobs.push(job),
    cancel: async () => {},
    active: async () => [],
  };
  const uploads = createUploads({ store, api, uploader, files });
  const notices = createNotices({
    store,
    port: phone.port,
    watcher: phone.watcher,
    refresh: () => uploads.check(),
    words: (notice) => noticeWords(notice, TEXTS.fr),
  });
  const missions = createMissions(store, api, files, uploads);
  return { store, uploads, notices, missions, jobs };
}

type App = ReturnType<typeof launch>;

function film({ store }: App, missionId: string, direction: Direction) {
  const stem = direction === "out" ? "aller" : "retour";
  store.setTake(missionId, direction, [
    {
      direction,
      position: 0,
      file: `${stem}-1.mp4`,
      gyroFile: null,
      durationMs: 40_000,
      sizeBytes: 40_000_000,
      recordedAt: "2026-12-30T10:00:00.000Z",
    },
  ]);
}

/** Une rue réservée et filmée des deux côtés, puis remise à l'envoi. */
async function filmAndSend(app: App, missionId = RUE_A) {
  signIn(app.store);
  await app.missions.reserve(missionId);
  film(app, missionId, "out");
  film(app, missionId, "back");
  await app.uploads.sync();
}

/** Ce que le serveur dit d'un essai une fois les deux vidéos reçues. */
function answer(
  { server }: ReturnType<typeof world>,
  state: "computing" | "done" | "rejected",
  { missionId = RUE_A, code = "no_motion" } = {},
) {
  const captures = ["out", "back"].map((direction) => ({
    direction,
    position: 0,
    task_state: state === "done" ? "succeeded" : state === "rejected" ? "rejected" : "running",
  }));
  const rejection = state === "rejected" ? { code, message: code } : null;
  server.essays.set(`essai-${missionId}`, { state, rejection, captures });
}

/** Le premier tournage, avec la réponse à la proposition. */
async function answered(accept = true) {
  const phone = world();
  const app = launch(phone);
  await filmAndSend(app);
  await (accept ? app.notices.accept() : app.notices.decline());
  return { ...phone, app };
}

test("proposées après la première rue filmée des deux côtés, pas avant", async () => {
  const at = world();
  const app = launch(at);
  signIn(app.store);
  await app.missions.reserve(RUE_A);
  assert.equal(shouldOffer(app.store.get()), false);
  film(app, RUE_A, "out");
  assert.equal(shouldOffer(app.store.get()), false, "le retour manque");
  film(app, RUE_A, "back");
  assert.equal(shouldOffer(app.store.get()), true);
  assert.equal(shouldOffer(launch(at).store.get()), true, "sans réponse, la question revient");
});

for (const [name, refuse] of [
  ["« Non merci »", (app: App) => app.notices.decline()],
  ["le refus d'Android", (app: App) => app.notices.accept()],
  ["la suite", (app: App) => app.notices.accept()],
] as const) {
  test(`après ${name}, un nouveau tournage ne repose pas la question`, async () => {
    const at = world();
    at.phone.answer = name === "la suite" ? "granted" : "refused";
    const app = launch(at);
    await filmAndSend(app);
    await refuse(app);
    const again = launch(at);
    await filmAndSend(again, RUE_B);
    assert.equal(shouldOffer(again.store.get()), false);
  });
}

test("application fermée, la scène publiée : une seule notification, qui ouvre la rue", async () => {
  const { app, ...at } = await answered();
  answer(at, "computing");
  await app.uploads.sync();
  answer(at, "done");

  const woken = launch(at);
  await woken.notices.check();

  assert.equal(at.phone.shown.length, 1);
  const [notification] = at.phone.shown;
  assert.equal(notification.title, "La rue des Manguiers est prête");
  assert.equal(notification.body, "Touchez pour la visiter.");
  const opened = openNotice(showTab("account"), parseNoticeData(notification.data)!);
  assert.deepEqual(opened, { route: showTab("map"), visit: RUE_A });

  await woken.notices.check();
  await launch(at).notices.check();
  await launch(at).notices.announce();
  assert.equal(at.phone.shown.length, 1, "une seule fois par résultat");
});

test("tout s'est passé application fermée : la seule nouvelle est que la rue est prête", async () => {
  const { app, ...at } = await answered();
  await app.notices.choose("sent", true);
  // Les deux envois ont fini et le calcul aussi, sans que l'application ne l'ait vu.
  answer(at, "done");
  const woken = launch(at);
  await woken.notices.check();

  assert.deepEqual(at.phone.shown.map((n) => n.data.kind), ["ready"]);
  assert.equal(woken.jobs.length, 0, "le réveil n'envoie rien");
  assert.ok(!at.server.calls.some((call) => call.includes("/api/files")));
});

test("une vidéo refusée : la notification donne la raison et ouvre le suivi qui la redit", async () => {
  const { app, ...at } = await answered();
  answer(at, "rejected");
  await app.notices.check();

  assert.equal(at.phone.shown.length, 1);
  const [{ title, body, data }] = at.phone.shown;
  assert.equal(title, "Rue des Manguiers à refilmer");
  assert.equal(body, "La caméra a pivoté presque sans avancer. La rue est redevenue libre.");
  const { route, visit } = openNotice(showTab("map"), parseNoticeData(data)!);
  assert.deepEqual(route, { tab: "missions", over: { name: "tracking", missionId: RUE_A } });
  assert.equal(visit, null);
  const [tracked] = trackedMissions(app.store.get(), app.uploads.live(), true);
  assert.equal(tracked.rejection, "no_motion");

  await launch(at).notices.check();
  assert.equal(at.phone.shown.length, 1);
});

test("un second essai de la même rue a sa propre annonce", async () => {
  const { app, ...at } = await answered();
  answer(at, "rejected");
  await app.notices.check();
  // Le serveur a libéré la rue : elle se réserve à nouveau, avec un autre essai.
  at.server.missions.get(RUE_A)!.token = null;
  const before = at.phone.shown[0].id;
  await filmAndSend(app);
  app.store.update(RUE_A, (mission) => ({ ...mission, reservationId: "essai-neuf" }));
  at.server.essays.set("essai-neuf", {
    state: "done",
    rejection: null,
    captures: ["out", "back"].map((direction) => ({ direction, position: 0, task_state: "succeeded" })),
  });
  await app.notices.check();

  assert.deepEqual(at.phone.shown.map((n) => n.data.kind), ["rejected", "ready"]);
  assert.notEqual(at.phone.shown[1].id, before);
});

for (const [kind, state] of [
  ["ready", "done"],
  ["rejected", "rejected"],
  ["sent", "computing"],
] as const) {
  test(`annonce coupée (${kind}) : aucune notification, et rien ne ressort en la remettant`, async () => {
    const { app, ...at } = await answered();
    await app.notices.choose(kind, false);
    answer(at, state);
    await app.notices.check();
    await app.notices.choose(kind, true);
    await app.notices.check();
    await launch(at).notices.check();

    assert.deepEqual(at.phone.shown, []);
    assert.equal(launch(at).store.get().notices.choices[kind], true, "le choix est gardé");
  });
}

test("l'envoi terminé est coupé au départ ; activé, il s'annonce une fois, puis la rue prête", async () => {
  const off = await answered();
  answer(off, "computing");
  await off.app.notices.check();
  assert.deepEqual(off.phone.shown, []);

  const { app, ...at } = await answered();
  await app.notices.choose("sent", true);
  answer(at, "computing");
  await app.notices.check();
  await app.notices.check();
  answer(at, "done");
  await launch(at).notices.check();

  assert.deepEqual(
    at.phone.shown.map((n) => n.title),
    ["La rue des Manguiers est envoyée", "La rue des Manguiers est prête"],
  );
});

for (const [state, shown] of [
  ["done", "done"],
  ["rejected", "rejected"],
] as const) {
  test(`Android refuse : aucune notification, « Mes missions » dit quand même « ${shown} »`, async () => {
    const at = world();
    at.phone.answer = "refused";
    const app = launch(at);
    await filmAndSend(app);
    await app.notices.accept();
    answer(at, state);
    await app.uploads.sync();
    await app.notices.announce();

    assert.deepEqual(at.phone.shown, []);
    const [tracked] = trackedMissions(app.store.get(), app.uploads.live(), true);
    assert.equal(tracked.state, shown);
    // Autorisées plus tard dans les réglages du téléphone : les vieilles nouvelles restent passées.
    at.phone.isAllowed = true;
    await launch(at).notices.check();
    assert.deepEqual(at.phone.shown, []);
  });
}

test("tant que la proposition n'a pas de réponse, la nouvelle attend", async () => {
  const at = world();
  at.phone.isAllowed = true; // avant Android 13, rien n'est à demander
  const app = launch(at);
  await filmAndSend(app);
  answer(at, "done");
  await app.notices.check();
  assert.deepEqual(at.phone.shown, []);
  await app.notices.accept();
  await app.notices.announce();
  assert.equal(at.phone.shown.length, 1);
});

test("« Non merci » coupe les trois, même là où Android n'a rien à demander", async () => {
  const at = world();
  at.phone.isAllowed = true;
  const app = launch(at);
  await filmAndSend(app);
  await app.notices.decline();
  answer(at, "done");
  await app.notices.check();

  assert.equal(at.phone.questions, 0);
  assert.deepEqual(at.phone.shown, []);
  assert.deepEqual(app.store.get().notices.choices, { ready: false, rejected: false, sent: false });
});

test("sans serveur au réveil, rien ne se passe ; au réveil suivant, la nouvelle arrive", async () => {
  const { app: _, ...at } = await answered();
  answer(at, "done");
  at.server.online = false;
  await launch(at).notices.check();
  assert.deepEqual(at.phone.shown, []);
  at.server.online = true;
  await launch(at).notices.check();
  assert.equal(at.phone.shown.length, 1);
});

test("une notification qu'Android n'a pas prise reste à dire", async () => {
  const { app, ...at } = await answered();
  answer(at, "done");
  at.phone.isBroken = true;
  await app.notices.check();
  at.phone.isBroken = false;
  await app.notices.announce();
  assert.equal(at.phone.shown.length, 1);
});

test("deux demandes en même temps ne disent pas deux fois la même chose", async () => {
  const { app, ...at } = await answered();
  answer(at, "done");
  await app.uploads.sync();
  await Promise.all([app.notices.announce(), app.notices.announce(), app.notices.check()]);
  assert.equal(at.phone.shown.length, 1);
});

test("un envoi demandé pendant le tour du réveil part quand même", async () => {
  const at = world();
  const app = launch(at);
  signIn(app.store);
  await app.missions.reserve(RUE_A);
  film(app, RUE_A, "out");
  film(app, RUE_A, "back");
  await app.uploads.check();
  assert.equal(app.jobs.length, 0);
  await Promise.all([app.uploads.check(), app.uploads.sync()]);
  assert.equal(app.jobs.length, 2);
});

test("un envoi resté sans serveur ne fait pas envoyer le réveil suivant", async () => {
  const at = world();
  const app = launch(at);
  signIn(app.store);
  await app.missions.reserve(RUE_A);
  film(app, RUE_A, "out");
  film(app, RUE_A, "back");
  at.server.online = false;
  await Promise.all([app.uploads.check(), app.uploads.sync()]);
  at.server.online = true;
  await app.uploads.check();
  assert.equal(app.jobs.length, 0);
});

test("le réveil ne tourne que si une annonce est voulue et permise", async () => {
  const at = world();
  const app = launch(at);
  at.phone.isAllowed = true;
  await app.notices.watch();
  assert.equal(at.phone.isWatching, false, "rien avant la réponse");

  await app.notices.accept();
  assert.equal(at.phone.isWatching, true);
  await app.notices.choose("ready", false);
  await app.notices.choose("rejected", false);
  assert.equal(at.phone.isWatching, false);
  await app.notices.choose("sent", true);
  assert.equal(at.phone.isWatching, true);
  at.phone.isAllowed = false; // coupées dans les réglages du téléphone
  await app.notices.watch();
  assert.equal(at.phone.isWatching, false);
});

test("un choix fait dans les réglages répond à la proposition et demande l'autorisation", async () => {
  const at = world();
  const app = launch(at);
  await app.notices.choose("sent", true);
  assert.equal(at.phone.questions, 1);
  await filmAndSend(app);
  assert.equal(shouldOffer(app.store.get()), false);
});

test("autoriser depuis les réglages lance le réveil", async () => {
  const at = world();
  await launch(at).notices.allow();
  assert.equal(at.phone.isWatching, true);
});

test("ce que les réglages résument", () => {
  assert.equal(TEXTS.fr.noticeSummary(["ready", "rejected"]), "Rues prêtes et vidéos refusées");
  assert.equal(TEXTS.fr.noticeSummary(["ready", "rejected", "sent"]), "Rues prêtes, vidéos refusées et envois terminés");
  assert.equal(TEXTS.fr.noticeSummary(["sent"]), "Envois terminés");
  assert.equal(TEXTS.en.noticeSummary([]), "Off");
});

test("un état écrit avant les notifications : rien n'est tenu pour répondu, deux annonces actives", () => {
  const old = JSON.stringify({ version: 1, server: null, held: [] });
  const state = createStore({ read: () => [old], write: () => {} }).get();
  assert.equal(state.seen.notifications, false);
  assert.deepEqual(state.notices, { choices: { ready: true, rejected: true, sent: false }, told: [] });
});

test("un toucher pendant un tournage ne ferme pas la caméra", () => {
  const camera = openOver(showTab("missions"), { name: "camera", missionId: RUE_B, direction: "out" });
  for (const kind of ["ready", "rejected", "sent"] as const) {
    assert.deepEqual(openNotice(camera, { kind, mission_id: RUE_A }), { route: camera, visit: null });
  }
});

test("seules les données de nos notifications sont suivies", () => {
  for (const data of [null, "ready", {}, { kind: "ready" }, { kind: "autre", mission_id: RUE_A }, { mission_id: RUE_A }]) {
    assert.equal(parseNoticeData(data), null, JSON.stringify(data));
  }
});

test("la visite demandée est celle que la carte reconnaît", () => {
  const url = visitUrl("http://pc:8000", RUE_A, "en", "dark");
  assert.equal(url, `http://pc:8000/visite/${RUE_A}?lang=en&theme=dark`);
  assert.equal(isVisit(url, "http://pc:8000"), true);
});

test("le refus sans raison connue, et le boulevard au masculin", () => {
  const notice = { missionId: RUE_A, reservationId: "e", rejection: "inconnu" };
  const refused = noticeWords({ ...notice, kind: "rejected", name: "Rue X" }, TEXTS.fr);
  assert.equal(refused.body, "Le serveur n’a pas pu en faire une scène. La rue est redevenue libre.");
  const ready = noticeWords({ ...notice, kind: "ready", name: "Boulevard des Flamboyants" }, TEXTS.fr);
  assert.equal(ready.title, "Le boulevard des Flamboyants est prêt");
});
