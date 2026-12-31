/** L'adresse du serveur que la personne saisit (E02-REQ-01), sur le Wi-Fi local. */

const DEFAULT_PORT = 8000;
const PATTERN =
  /^(?:(https?):\/\/)?([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)(?::(\d{1,5}))?\/?$/i;

/** `192.168.1.20` devient `http://192.168.1.20:8000` ; `null` si ce n'est pas une adresse. */
export function normalizeAddress(input: string): string | null {
  const match = PATTERN.exec(input.trim());
  if (!match) return null;
  const scheme = (match[1] ?? "http").toLowerCase();
  const host = match[2].toLowerCase();
  // Une suite de chiffres et de points est une adresse IPv4 : quatre nombres de 0 à 255.
  if (/^[\d.]+$/.test(host)) {
    const parts = host.split(".");
    if (parts.length !== 4 || parts.some((part) => Number(part) > 255)) return null;
  }
  const port = match[3] === undefined ? DEFAULT_PORT : Number(match[3]);
  if (port < 1 || port > 65535) return null;
  // La WebView écrit les adresses sans le port par défaut.
  const usual = scheme === "http" ? 80 : 443;
  return `${scheme}://${host}${port === usual ? "" : `:${port}`}`;
}

export const hostOf = (server: string) => server.replace(/^https?:\/\//, "");

/** La page de la carte, avec la langue et le thème de l'application. */
export const pageUrl = (server: string, lang: string, theme: string) =>
  `${server}/?lang=${lang}&theme=${theme}`;

/** La page de visite d'une rue, avec la langue et le thème de l'application. */
export const visitUrl = (server: string, missionId: string, lang: string, theme: string) =>
  `${server}/visite/${encodeURIComponent(missionId)}?lang=${lang}&theme=${theme}`;

/** La visite d'une rue, ouverte depuis la carte : elle prend tout l'écran (E04-REQ-04). */
export const isVisit = (url: string, server: string) => url.startsWith(`${server}/visite/`);

/** Seuls les messages d'une page du serveur sont écoutés. */
export const isFromServer = (url: string, server: string) =>
  url === server || url.startsWith(`${server}/`);
