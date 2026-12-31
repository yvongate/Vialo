/** Les adresses des deux pages : la carte (`/`) et la visite (`/visite/<mission_id>`).
 * La langue et le thème (`?lang=`, `?theme=`) suivent d'une page à l'autre ; `?bout=` dit par quel
 * bout on entre dans une rue voisine.
 */
import type { End } from "./api.ts";

export const visitUrl = (missionId: string, search: string) =>
  `/visite/${encodeURIComponent(missionId)}${search}`;

/** La carte, avec la fiche de la rue ouverte. */
export function mapUrl(missionId: string | null, search: string): string {
  const query = new URLSearchParams(search);
  query.delete("bout"); // sinon, la rue visitée ensuite s'ouvrirait par ce bout
  const kept = String(query);
  return `/${kept && `?${kept}`}${missionId ? `#${missionId}` : ""}`;
}

/** La visite d'une rue voisine, ouverte au bout partagé (E07-REQ-02). */
export function neighborUrl(missionId: string, end: End, search: string): string {
  const query = new URLSearchParams(search);
  query.set("bout", end);
  return visitUrl(missionId, `?${query}`);
}

/** Le bout par lequel on entre ; `null` : la visite commence au point A. */
export function entryOf(search: string): End | null {
  const end = new URLSearchParams(search).get("bout");
  return end === "A" || end === "B" ? end : null;
}

/** Vrai quand la visite a été ouverte depuis la carte : y revenir se fait par le retour. */
export function cameFromMap(referrer: string, origin: string): boolean {
  if (!URL.canParse(referrer)) return false;
  const from = new URL(referrer);
  return from.origin === origin && from.pathname === "/";
}

/** La mémoire de l'onglet, qui passe d'une page à l'autre. */
export type TabMemory = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** La rue atteinte au dernier carrefour. */
const CROSSED = "vialo.carrefour";

export function tabMemory(): TabMemory | null {
  try {
    return sessionStorage;
  } catch {
    return null; // refusée par le navigateur
  }
}

/** La carte est la page d'avant : la visite en vient, ou a remplacé, à un carrefour, une visite
 * qui en venait. */
export const openedFromMap = (
  memory: TabMemory | null,
  referrer: string,
  origin: string,
  missionId: string | null,
) => cameFromMap(referrer, origin) || (missionId !== null && memory?.getItem(CROSSED) === missionId);

/** Au carrefour, la carte restée derrière porte encore la fiche de la rue quittée : noter la rue
 * atteinte, pour qu'elle la remplace. */
export function noteCrossing(
  memory: TabMemory | null,
  referrer: string,
  origin: string,
  from: string | null,
  to: string,
): void {
  if (openedFromMap(memory, referrer, origin, from)) memory?.setItem(CROSSED, to);
}

/** La rue atteinte depuis que la carte a été quittée, donnée une seule fois. */
export function takeCrossing(memory: TabMemory | null): string | null {
  const reached = memory?.getItem(CROSSED) ?? null;
  memory?.removeItem(CROSSED);
  return reached;
}

/** Ce que la page de visite doit montrer. `folder` : une scène de ce PC, pour le développement. */
export type Source = { kind: "mission"; id: string } | { kind: "folder"; name: string };

export function sourceOf(pathname: string, search: string): Source {
  const mission = /^\/visite\/([^/]+)\/?$/.exec(pathname);
  if (mission) return { kind: "mission", id: mission[1] };
  return { kind: "folder", name: new URLSearchParams(search).get("scene") ?? "salon" };
}
