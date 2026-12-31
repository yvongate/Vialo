/** Les réglages : ce que chaque ligne ouvre, comment on en revient, et les crédits
 * (E08-REQ-07 et 10). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { CREDITS } from "../src/logic/credits.ts";
import { back, closeOver, openAbove, openOver, type Over, showTab } from "../src/logic/navigation.ts";
import { TEXTS } from "../src/ui/texts.ts";

const SERVER = "http://pc:8000";
const LIST: Over = { name: "settings", page: "list" };

test("chaque ligne s'ouvre au-dessus des réglages ; le retour y ramène, puis au compte", () => {
  const settings = openOver(showTab("account"), LIST);
  const rows: Over[] = [
    { name: "address" },
    { name: "settings", page: "notifications" },
    { name: "settings", page: "language" },
    { name: "settings", page: "appearance" },
    { name: "settings", page: "gestures" },
    { name: "intro" },
    { name: "settings", page: "about" },
    { name: "deletion" },
  ];
  for (const row of rows) {
    const opened = openAbove(settings, row);
    assert.deepEqual(opened.over, row);
    for (const closed of [closeOver(opened), back(opened, SERVER)!]) {
      assert.deepEqual(closed.over, LIST, JSON.stringify(row));
      assert.equal(closed.tab, "account");
    }
  }
  assert.deepEqual(back(settings, SERVER), showTab("account"));
});

test("un écran ouvert ailleurs ne ramène pas aux réglages", () => {
  const opened = openAbove(openOver(showTab("account"), LIST), { name: "intro" });
  assert.deepEqual(back(openOver(opened, { name: "address" }), SERVER), showTab("account"));
  assert.deepEqual(closeOver(openAbove(showTab("map"), { name: "address" })), showTab("map"));
});

const thirdParty = readFileSync(new URL("../../../THIRD_PARTY.md", import.meta.url), "utf8");

/** Les noms en lien dans un texte Markdown. */
const linked = (text: string) => [...text.matchAll(/\[([^\]]+)\]\([^)]+\)/g)].map(([, name]) => name);

/** Chaque projet de `THIRD_PARTY.md` et la case de sa licence. */
function thirdPartyProjects(): Map<string, string> {
  const projects = new Map<string, string>();
  for (const line of thirdParty.split(/\r?\n/)) {
    const [, project, , licence] = line.split("|").map((cell) => cell.trim());
    if (licence === undefined) continue;
    for (const name of linked(project)) projects.set(name, licence);
  }
  const fonts = thirdParty.slice(thirdParty.indexOf("## Polices")).split("## Serveur")[0];
  projects.set("Barlow", fonts);
  return projects;
}

test("« À propos » crédite les projets de THIRD_PARTY.md, tous et eux seuls", () => {
  const projects = thirdPartyProjects();
  projects.delete("Barlow et Barlow Semi Condensed");
  assert.deepEqual(CREDITS.map(([name]) => name).sort(), [...projects.keys()].sort());
});

test("chaque licence affichée est celle de THIRD_PARTY.md", () => {
  const projects = thirdPartyProjects();
  // Ce que THIRD_PARTY.md écrit en d'autres mots.
  const written: Record<string, string> = {
    research: "recherche seulement",
    freeService: "service libre",
    "OFL 1.1": "SIL Open Font 1.1",
  };
  for (const [name, licence] of CREDITS) {
    const cell = projects.get(name)!;
    assert.ok(cell.includes(written[licence] ?? licence), `${name} : ${licence} absente de « ${cell} »`);
  }
  assert.equal(TEXTS.fr.researchOnly, "recherche seulement");
  assert.equal(TEXTS.fr.freeService, "service libre");
});

test("chaque projet crédité a son rôle dans les deux langues", () => {
  for (const texts of Object.values(TEXTS)) {
    assert.deepEqual(Object.keys(texts.creditRoles).sort(), CREDITS.map(([name]) => name).sort());
  }
});
