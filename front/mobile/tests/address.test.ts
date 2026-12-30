import assert from "node:assert/strict";
import { test } from "node:test";

import { isFromServer, isVisit, normalizeAddress, pageUrl } from "../src/logic/address.ts";

test("l'adresse saisie est complétée", () => {
  assert.equal(normalizeAddress(" 192.168.1.20 "), "http://192.168.1.20:8000");
  assert.equal(normalizeAddress("192.168.1.20:8123/"), "http://192.168.1.20:8123");
  assert.equal(normalizeAddress("HTTP://Mon-PC.local:8000"), "http://mon-pc.local:8000");
  assert.equal(normalizeAddress("http://mon-pc.local:80"), "http://mon-pc.local");
});

test("ce qui n'est pas une adresse de serveur est refusé", () => {
  // `new URL` accepterait « 192.168.1 » (lu comme 192.168.0.1) et un chemin.
  for (const input of ["", "192.168.1", "300.1.1.1", "192.168.1.20:99999", "192.168.1.20:0"]) {
    assert.equal(normalizeAddress(input), null, input);
  }
  for (const input of ["192.168.1.20/admin", "ftp://pc", "mon pc", "user@pc", "pc?x=1", "-pc"]) {
    assert.equal(normalizeAddress(input), null, input);
  }
});

test("seules les pages du serveur sont écoutées", () => {
  const server = "http://192.168.1.20:8000";
  assert.equal(isFromServer(pageUrl(server, "fr", "dark"), server), true);
  assert.equal(isFromServer("http://192.168.1.20:80001/", server), false);
  assert.equal(isFromServer("https://www.openstreetmap.org/copyright", server), false);
});

test("la visite d'une rue est reconnue à son adresse", () => {
  const server = "http://192.168.1.20:8000";
  assert.equal(isVisit(`${server}/visite/abc?lang=fr&theme=dark`, server), true);
  assert.equal(isVisit(pageUrl(server, "fr", "dark"), server), false);
  assert.equal(isVisit(`${server}/#abc`, server), false);
  assert.equal(isVisit("http://ailleurs/visite/abc", server), false);
});
