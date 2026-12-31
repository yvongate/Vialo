/** Langue et thème des pages : `?lang=` et `?theme=` (mis par l'application), sinon le navigateur. */

export type Lang = "fr" | "en";
export type Theme = "light" | "dark";

/** Une autre langue que le français et l'anglais donne le français. */
export function chooseLang(search: string, languages: readonly string[]): Lang {
  const asked = new URLSearchParams(search).get("lang");
  if (asked === "fr" || asked === "en") return asked;
  return languages[0]?.toLowerCase().startsWith("en") ? "en" : "fr";
}

export function chooseTheme(search: string, prefersDark: boolean): Theme {
  const asked = new URLSearchParams(search).get("theme");
  if (asked === "light" || asked === "dark") return asked;
  return prefersDark ? "dark" : "light";
}

/** Pose `lang` et `data-theme` sur la page. `onTheme` suit ensuite les changements du système. */
export function applyPreferences(onTheme: () => void = () => {}): Lang {
  const root = document.documentElement;
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const lang = chooseLang(location.search, navigator.languages);
  root.lang = lang;
  root.dataset.theme = chooseTheme(location.search, dark.matches);
  dark.addEventListener("change", () => {
    const theme = chooseTheme(location.search, dark.matches);
    if (theme === root.dataset.theme) return;
    root.dataset.theme = theme;
    onTheme();
  });
  return lang;
}
