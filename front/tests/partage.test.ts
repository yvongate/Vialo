import assert from "node:assert/strict";
import { test } from "node:test";
import { card } from "../src/carte/model.ts";
import type { Mission } from "../src/common/api.ts";
import { copyText, isShareable, qrModules, qrPath, shareUrl } from "../src/common/share.ts";
import { TEXTS } from "../src/common/texts.ts";
import { readQrPath } from "./qr-reader.ts";

const ID = "3f2b8c1e-5a47-4d09-9e1b-7c6a2f0d8b53";

const done: Mission = {
  id: ID,
  name: "Rue des Flamboyants",
  line: { type: "LineString", coordinates: [[-3.95, 5.294], [-3.95, 5.295]] },
  length_m: 145,
  state: "done",
  author: "aminata.k",
  last_rejection: null,
  captures: [
    { id: "c", direction: "out", position: 0, task_state: "succeeded", scene_id: "scene" },
  ],
};

const kinds = (mission: Mission, canShare: boolean, inApp = false) =>
  card(mission, {
    missions: [mission],
    held: new Set(),
    inApp,
    canShare,
    failure: null,
    texts: TEXTS.fr,
  }).actions.map((action) => action.kind);

test("la fiche d'une rue faite propose « Partager », dans un navigateur et dans l'application", () => {
  for (const inApp of [false, true]) assert.deepEqual(kinds(done, true, inApp), ["visit", "share"]);
});

test("ni une rue pas faite, ni une adresse inutilisable ne proposent le partage", () => {
  assert.deepEqual(kinds(done, false), ["visit"]);
  for (const state of ["free", "reserved", "computing"] as const) {
    assert.ok(!kinds({ ...done, state }, true, true).includes("share"), state);
  }
  assert.deepEqual(kinds({ ...done, captures: [] }, true), []);
});

test("une adresse qui ne vaut que pour cette machine ne se partage pas", () => {
  // `hostname`, tel que le navigateur l'écrit.
  for (const host of ["localhost", "vialo.localhost", "localhost.", "127.0.0.1", "127.1.2.3", "0.0.0.0", "[::1]", "[::]"]) {
    assert.equal(isShareable(host), false, host);
  }
  for (const host of ["192.168.1.20", "10.0.0.2", "172.16.4.1", "mon-pc.local", "mylocalhost", "localhost.maison", "127.maison"]) {
    assert.equal(isShareable(host), true, host);
  }
});

test("le code QR, relu, donne l'adresse de la visite de la rue, sans langue ni thème", () => {
  // Du plus court au plus long : un bloc, puis plusieurs blocs entrelacés.
  for (const origin of ["http://10.0.0.2", "http://192.168.100.200:8000", "http://ordinateur-de-la-maison.local:8000"]) {
    const url = shareUrl(origin, ID);
    assert.equal(url, `${origin}/visite/${ID}`);
    assert.equal(readQrPath(qrPath(qrModules(url))), url);
  }
});

/** La page réduite à ce que la copie touche. `allows` : le navigateur accepte-t-il la commande ? */
function fakePage(allows: boolean) {
  let listener: ((event: unknown) => void) | null = null;
  const page = {
    clipboard: null as string | null,
    selected: null as unknown,
    getSelection: () => ({
      selectAllChildren: (node: unknown) => (page.selected = node),
      removeAllRanges: () => (page.selected = null),
    }),
    addEventListener: (_type: string, added: (event: unknown) => void) => (listener = added),
    removeEventListener: (_type: string, removed: unknown) => {
      if (listener === removed) listener = null;
    },
    execCommand: (command: string) => {
      if (command !== "copy" || !allows) return false;
      listener?.({
        preventDefault: () => {},
        clipboardData: { setData: (_format: string, text: string) => (page.clipboard = text) },
      });
      return true;
    },
    isListening: () => listener !== null,
  };
  return page;
}

const copy = (page: ReturnType<typeof fakePage>) =>
  copyText("http://10.0.0.2/visite/a", "lien" as unknown as Node, page as unknown as Document);

test("copier met l'adresse dans le presse-papiers et le dit", () => {
  const page = fakePage(true);
  assert.equal(copy(page), true);
  assert.equal(page.clipboard, "http://10.0.0.2/visite/a");
  assert.equal(page.selected, null);
  assert.equal(page.isListening(), false);
});

test("un navigateur qui refuse la copie laisse le lien sélectionné", () => {
  const page = fakePage(false);
  assert.equal(copy(page), false);
  assert.equal(page.clipboard, null);
  assert.equal(page.selected, "lien");
  assert.equal(page.isListening(), false);
});
