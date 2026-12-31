/** Ce que la page de la carte sait : les rues que le serveur a rendues, et celles que l'application
 * dit réservées par ce téléphone. Les réponses ne reviennent pas toujours dans l'ordre des
 * demandes : seule la plus récente compte. */
import type { Mission } from "../common/api.ts";

export function createFeed(fetchStreets: () => Promise<Mission[]>, redraw: () => void) {
  const feed = {
    missions: null as Mission[] | null,
    unreachable: false,
    /** « Réessayer » a été touché : lui seul montre un chargement. */
    retrying: false,
    held: new Set<string>() as ReadonlySet<string>,
  };
  let requests = 0;
  let announces = 0;

  async function load(redraws = true): Promise<void> {
    const request = ++requests;
    const answer = await fetchStreets().catch((error: unknown) => {
      console.warn(error);
      return null;
    });
    if (request !== requests) return;
    feed.missions = answer ?? feed.missions;
    feed.unreachable = answer === null;
    feed.retrying = false;
    if (redraws) redraw();
  }

  /** Les réservations annoncées par l'application, montrées avec la liste qui les suit : une rue
   * abandonnée ne passe pas par « prise ». `false` : une annonce plus récente est arrivée. */
  async function announce(ids: string[]): Promise<boolean> {
    const rank = ++announces;
    await load(false);
    if (rank !== announces) return false;
    feed.held = new Set(ids);
    return true;
  }

  function retry(): Promise<void> {
    feed.retrying = true;
    redraw();
    return load();
  }

  return Object.assign(feed, { load, announce, retry });
}
