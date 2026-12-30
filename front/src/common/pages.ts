/** Les adresses des deux pages : la carte (`/`) et la visite (`/visite/<mission_id>`).
 * La langue et le thème (`?lang=`, `?theme=`) suivent d'une page à l'autre.
 */

export const visitUrl = (missionId: string, search: string) =>
  `/visite/${encodeURIComponent(missionId)}${search}`;

/** La carte, avec la fiche de la rue ouverte. */
export const mapUrl = (missionId: string | null, search: string) =>
  `/${search}${missionId ? `#${missionId}` : ""}`;

/** Vrai quand la visite a été ouverte depuis la carte : y revenir se fait par le retour. */
export function cameFromMap(referrer: string, origin: string): boolean {
  if (!URL.canParse(referrer)) return false;
  const from = new URL(referrer);
  return from.origin === origin && from.pathname === "/";
}

/** Ce que la page de visite doit montrer. `folder` : une scène de ce PC, pour le développement. */
export type Source = { kind: "mission"; id: string } | { kind: "folder"; name: string };

export function sourceOf(pathname: string, search: string): Source {
  const mission = /^\/visite\/([^/]+)\/?$/.exec(pathname);
  if (mission) return { kind: "mission", id: mission[1] };
  return { kind: "folder", name: new URLSearchParams(search).get("scene") ?? "salon" };
}
