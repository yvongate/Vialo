/** Les messages entre la page de la carte et l'application
 * (docs/architecture-serveur.md, « Carte vers application »). */
import { errorCode, type Missions } from "./missions.ts";
import type { Store } from "./store.ts";

export type AppMessage =
  | { type: "held"; mission_ids: string[] }
  | { type: "error"; mission_id: string; code: string };

export type PageMessage =
  | { type: "ready" }
  | { type: "reserve" | "film" | "abandon"; mission_id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parsePageMessage(data: string): PageMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { type, mission_id } = value as Record<string, unknown>;
  if (type === "ready") return { type };
  if (type !== "reserve" && type !== "film" && type !== "abandon") return null;
  // L'identifiant entre dans une adresse de l'API : un UUID et rien d'autre.
  return typeof mission_id === "string" && UUID.test(mission_id) ? { type, mission_id } : null;
}

export interface Bridge {
  receive(data: string): Promise<void>;
  close(): void;
}

export interface BridgeDeps {
  store: Store;
  missions: Missions;
  post(message: AppMessage): void;
  openMissions(): void;
  /** Réserver demande un compte : l'ouvrir, puis réserver cette rue. */
  signIn(missionId: string): void;
}

export function createBridge({ store, missions, post, openMissions, signIn }: BridgeDeps): Bridge {
  const ids = () => store.get().held.map((held) => held.missionId);
  let ready = false;
  let sent = "";
  const busy = new Set<string>();

  function sendHeld(): void {
    const mission_ids = ids();
    sent = mission_ids.join();
    post({ type: "held", mission_ids });
  }

  // Après chaque réservation ou abandon, même décidé hors de la carte.
  const unsubscribe = store.subscribe(() => {
    if (ready && ids().join() !== sent) sendHeld();
  });

  return {
    close: unsubscribe,
    async receive(data) {
      const message = parsePageMessage(data);
      if (!message) return;
      // Une page qui parle écoute aussi.
      ready = true;
      if (message.type === "ready") return sendHeld();
      if (message.type === "film") return openMissions();
      const { type, mission_id } = message;
      if (busy.has(mission_id)) return;
      busy.add(mission_id);
      try {
        const known = store.find(mission_id) !== undefined;
        await missions[type](mission_id);
        // Rien n'a changé : la page attend quand même une réponse.
        if (known === (type === "reserve")) sendHeld();
      } catch (error) {
        const code = errorCode(error);
        // La page est prévenue aussi : elle cesse d'attendre sa réponse.
        post({ type: "error", mission_id, code });
        if (code === "session_required") signIn(mission_id);
      } finally {
        busy.delete(mission_id);
      }
    },
  };
}
