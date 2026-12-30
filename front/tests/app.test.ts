import assert from "node:assert/strict";
import { test } from "node:test";
import { type AppMessage, connectApp, type Host, parseAppMessage } from "../src/common/app.ts";
import { chooseLang, chooseTheme } from "../src/common/preferences.ts";

/** Une fenêtre réduite : comme une WebView, ou comme un navigateur sans `ReactNativeWebView`. */
function window_(inApp: boolean) {
  const sent: string[] = [];
  const target = new EventTarget();
  const document = new EventTarget();
  const host = {
    ReactNativeWebView: inApp ? { postMessage: (data: string) => sent.push(data) } : undefined,
    addEventListener: target.addEventListener.bind(target),
    document,
  } as unknown as Host;
  return { host, sent, target, document };
}

const message = (data: unknown) => new MessageEvent("message", { data });

test("dans un navigateur, il n'y a pas d'application et rien n'est écouté", () => {
  const { host, target } = window_(false);
  const received: AppMessage[] = [];
  assert.equal(connectApp(host, (m) => received.push(m)), null);
  target.dispatchEvent(message('{"type":"held","mission_ids":["a"]}'));
  assert.deepEqual(received, []);
});

test("les demandes partent en JSON, comme dans l'architecture", () => {
  const { host, sent } = window_(true);
  const app = connectApp(host, () => {})!;
  app.send({ type: "ready" });
  app.send({ type: "reserve", mission_id: "a" });
  assert.deepEqual(sent.map((data) => JSON.parse(data)), [{ type: "ready" }, { type: "reserve", mission_id: "a" }]);
});

test("les réponses arrivent par la fenêtre (iOS) ou par le document (Android), une seule fois", () => {
  const { host, target, document } = window_(true);
  const received: AppMessage[] = [];
  connectApp(host, (m) => received.push(m));
  const bubbling = message('{"type":"held","mission_ids":[]}');
  document.dispatchEvent(bubbling);
  target.dispatchEvent(message('{"type":"error","mission_id":"a","code":"mission_not_free"}'));
  assert.deepEqual(received, [
    { type: "held", mission_ids: [] },
    { type: "error", mission_id: "a", code: "mission_not_free" },
  ]);
});

test("un message inconnu ou mal formé est ignoré", () => {
  for (const data of ["", "bonjour", "null", "[]", '{"type":"held"}', '{"type":"held","mission_ids":[1]}',
    '{"type":"error","mission_id":"a"}', '{"type":"autre"}', 12, undefined]) {
    assert.equal(parseAppMessage(data), null, String(data));
  }
});

test("la langue et le thème viennent de l'adresse, sinon du navigateur", () => {
  assert.equal(chooseLang("?lang=en", ["fr-FR"]), "en");
  assert.equal(chooseLang("?lang=fr", ["en-US"]), "fr");
  assert.equal(chooseLang("", ["en-GB", "fr"]), "en");
  assert.equal(chooseLang("?lang=de", ["es-ES", "en"]), "fr");
  assert.equal(chooseLang("", []), "fr");
  assert.equal(chooseTheme("?theme=dark", false), "dark");
  assert.equal(chooseTheme("?theme=light", true), "light");
  assert.equal(chooseTheme("?theme=rose", true), "dark");
  assert.equal(chooseTheme("", false), "light");
});
