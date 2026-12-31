/** La langue et le thème : le téléphone ou le choix de la personne, sur l'application comme sur
 * la carte (E08-REQ-08 et 09). */
import assert from "node:assert/strict";
import { test } from "node:test";

import { chooseLang, chooseTheme } from "../../src/common/preferences.ts";
import { TEXTS as PAGE_TEXTS } from "../../src/common/texts.ts";
import { pageUrl } from "../src/logic/address.ts";
import { langOf, phoneLang, themeOf } from "../src/logic/preferences.ts";
import { createStore } from "../src/logic/store.ts";
import { TEXTS } from "../src/ui/texts.ts";
import { fakeStorage, SERVER, SESSION } from "./fakes.ts";

/** Ce que la page de la carte affiche, avec l'adresse que l'application lui donne. Son navigateur
 * est réglé autrement, pour voir que l'adresse l'emporte. */
function onTheMap(lang: string, theme: string) {
  const { search } = new URL(pageUrl(SERVER, lang, theme));
  return [chooseLang(search, [lang === "fr" ? "en-US" : "fr-FR"]), chooseTheme(search, theme === "light")];
}

test("téléphone en français, anglais puis espagnol : français, anglais, français, carte comprise", () => {
  const { prefs } = createStore(fakeStorage()).get();
  for (const [locale, expected] of [
    ["fr-FR", "fr"],
    ["en-GB", "en"],
    ["es-ES", "fr"],
    ["EN-us", "en"],
    ["", "fr"],
  ]) {
    const lang = langOf(prefs, locale);
    assert.equal(lang, expected, locale);
    assert.equal(onTheMap(lang, "light")[0], expected, `carte, ${locale}`);
  }
  assert.equal(phoneLang("es-ES"), "fr");
});

test("sans choix, le thème est celui du téléphone, clair quand il ne dit rien", () => {
  const { prefs } = createStore(fakeStorage()).get();
  assert.equal(themeOf(prefs, "dark"), "dark");
  assert.equal(themeOf(prefs, "light"), "light");
  assert.equal(themeOf(prefs, null), "light");
  assert.equal(themeOf(prefs, "unspecified"), "light");
});

test("English et Sombre l'emportent sur le téléphone et restent après un redémarrage", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  let changes = 0;
  store.subscribe(() => changes++);
  store.setPreferences({ lang: "en" });
  store.setPreferences({ theme: "dark" });
  assert.equal(changes, 2, "les écrans sont prévenus");

  const { prefs } = createStore(storage).get();
  assert.equal(langOf(prefs, "fr-FR"), "en");
  assert.equal(themeOf(prefs, "light"), "dark");
  assert.deepEqual(onTheMap(langOf(prefs, "fr-FR"), themeOf(prefs, "light")), ["en", "dark"]);

  createStore(storage).setPreferences({ lang: null });
  const after = createStore(storage).get().prefs;
  assert.equal(langOf(after, "fr-FR"), "fr", "de nouveau comme le téléphone");
  assert.equal(themeOf(after, "light"), "dark", "l'autre choix ne bouge pas");
});

test("un état écrit avant les réglages, ou abîmé, suit le téléphone sans rien perdre", () => {
  for (const prefs of [undefined, null, {}, { lang: "es", theme: "rose" }, { lang: "FR", theme: 1 }]) {
    const old = JSON.stringify({ version: 1, server: SERVER, held: [], prefs });
    const state = createStore({ read: () => [old], write: () => {} }).get();
    assert.equal(state.server, SERVER);
    assert.deepEqual(state.prefs, { lang: null, theme: null }, JSON.stringify(prefs));
  }
});

test("un choix que le téléphone ne peut pas écrire ne change rien", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  storage.broken = true;
  assert.throws(() => store.setPreferences({ theme: "dark" }));
  assert.equal(store.get().prefs.theme, null);
});

test("supprimer son compte garde la langue et l'apparence", () => {
  const store = createStore(fakeStorage());
  store.setServer(SERVER);
  store.setSession(SESSION);
  store.setPreferences({ lang: "en", theme: "dark" });
  store.erase(SESSION.pseudo);
  assert.deepEqual(store.get().prefs, { lang: "en", theme: "dark" });
});

/** Les chemins des textes d'un arbre ; une fonction compte pour un texte. */
function paths(value: unknown, path = ""): string[] {
  if (typeof value === "function") return [path];
  if (typeof value === "string") {
    assert.notEqual(value.trim(), "", `texte vide : ${path}`);
    return [path];
  }
  if (value === null) return [`${path} (aucun)`];
  assert.equal(typeof value, "object", path);
  return Object.entries(value as object).flatMap(([key, child]) => paths(child, `${path}.${key}`));
}

test("aucun texte ne manque dans l'une des deux langues, application et pages", () => {
  for (const texts of [TEXTS, PAGE_TEXTS]) {
    const french = paths(texts.fr).sort();
    assert.ok(french.length > 50);
    assert.deepEqual(paths(texts.en).sort(), french);
  }
});
