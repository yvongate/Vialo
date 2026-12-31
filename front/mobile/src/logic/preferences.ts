/** La langue et le thème : le choix de la personne, sinon ceux du téléphone (E08-REQ-08 et 09). */

export type Lang = "fr" | "en";
export type Theme = "light" | "dark";

/** `null` : comme le téléphone. */
export interface Preferences {
  lang: Lang | null;
  theme: Theme | null;
}

/** Une autre langue que l'anglais donne le français. `locale` : par exemple `en-GB`. */
export const phoneLang = (locale: string): Lang =>
  locale.toLowerCase().startsWith("en") ? "en" : "fr";

export const langOf = ({ lang }: Preferences, locale: string): Lang => lang ?? phoneLang(locale);

/** `phone` : ce qu'Android dit, quand il le dit. */
export const themeOf = ({ theme }: Preferences, phone: string | null | undefined): Theme =>
  theme ?? (phone === "dark" ? "dark" : "light");

/** Ce qui est relu du téléphone : une valeur absente ou inconnue suit le téléphone. */
export const readPreferences = (value: Partial<Preferences> | undefined): Preferences => ({
  lang: value?.lang === "fr" || value?.lang === "en" ? value.lang : null,
  theme: value?.theme === "light" || value?.theme === "dark" ? value.theme : null,
});
