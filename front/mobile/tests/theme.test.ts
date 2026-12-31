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

/** La luminance d'une couleur `#rrggbb`, comme la définit le WCAG. */
function luminance(color: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const part = parseInt(color.slice(start, start + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (ink: string, ground: string) => {
  const [dark, light] = [luminance(ink), luminance(ground)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
};

/** Chaque texte et les fonds sur lesquels les écrans et les pages l'écrivent. */
const TEXT_ON: [keyof typeof palettes.light, (keyof typeof palettes.light)[]][] = [
  ["text", ["bg", "surface", "surfaceFloat", "accentSoft"]],
  ["textDim", ["bg", "surface", "surfaceFloat", "accentSoft"]],
  ["textFaint", ["bg", "surface", "surfaceFloat"]],
  ["danger", ["bg", "surfaceFloat", "dangerSoft"]],
  ["successText", ["successSoft"]],
  ["accentText", ["accent"]],
  ["primaryText", ["primary"]],
];

test("en clair comme en sombre, les textes gardent 4,5:1 au moins", () => {
  assert.equal(contrast("#000000", "#ffffff"), 21);
  for (const [theme, colors] of Object.entries(palettes)) {
    for (const [ink, grounds] of TEXT_ON) {
      for (const ground of grounds) {
        // La caméra n'écrit ni en rouge, ni sur une feuille, ni sur les fonds clairs : sa palette
        // en hérite sans s'en servir.
        const isCameraUnused = ink === "danger" || ink === "successText" || ground === "surfaceFloat" || ground === "accentSoft";
        if (theme === "immersive" && isCameraUnused) continue;
        const ratio = contrast(colors[ink], colors[ground]);
        assert.ok(ratio >= 4.5, `${theme} : ${ink} sur ${ground}, ${ratio.toFixed(2)}:1`);
      }
    }
    // « Visiter » : texte blanc sur vert, le même dans les deux thèmes.
    assert.ok(contrast(palettes.light.bg, colors.successFill) >= 4.5, theme);
  }
});
