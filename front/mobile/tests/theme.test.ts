import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { palettes } from "../src/ui/theme.ts";

const css = readFileSync(new URL("../../styles/tokens.css", import.meta.url), "utf8");

/** Les variables d'un bloc de `tokens.css`. */
function block(selector: string): Record<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, selector);
  const body = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]),
  );
}

const root = block(":root");
const sheets = {
  light: root,
  dark: { ...root, ...block('[data-theme="dark"]') },
  immersive: { ...root, ...block('[data-surface="immersive"]') },
};
const cssName = (key: string) => `--${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

test("les couleurs de l'application sont celles de tokens.css", () => {
  for (const [theme, sheet] of Object.entries(sheets)) {
    const colors = palettes[theme as keyof typeof palettes];
    for (const [key, color] of Object.entries(colors)) {
      // `primary` est le nom de l'application pour le bouton encre (DESIGN.md, « Thème sombre »).
      if (key === "primary" || key === "primaryText") continue;
      assert.equal(color, sheet[cssName(key)], `${theme} : ${key}`);
    }
  }
});
