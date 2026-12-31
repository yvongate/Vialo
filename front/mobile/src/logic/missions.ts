/** Réserver et abandonner (E02-REQ-03, E02-REQ-14) : l'API, puis la mémoire du téléphone. */
import { type Api, ApiError, type MissionInfo, Unreachable } from "./api.ts";
import { sessionOf, type Store } from "./store.ts";
import type { Asked, Session } from "./types.ts";

export interface MissionFiles {
  /** Efface toutes les vidéos d'une mission. */
  deleteMission(missionId: string): void;
}

export interface Senders {
  /** Arrête les envois d'une mission. */
  cancel(missionId: string): Promise<void>;
}

export interface Missions {
  reserve(missionId: string): Promise<void>;
  /** Redemande les réservations dont la réponse s'est perdue. */
  recover(): Promise<void>;
  abandon(missionId: string): Promise<void>;
}

/** Réponses qui disent que la réservation n'est déjà plus à ce téléphone. */
const GONE = [403, 404, 409];
/** Refus clairs d'une demande : rien n'est réservé, sa clé ne resservira pas. */
const REFUSED = [404, 409, 422];

const KEY_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/** De quoi redemander la même réservation. React Native n'a pas de tirage cryptographique sans
 * paquet en plus ; la clé ne vaut que pour le compte connecté. */
const newKey = () =>
  Array.from({ length: 32 }, () => KEY_CHARS[Math.floor(Math.random() * KEY_CHARS.length)]).join("");

export function errorCode(error: unknown): string {
  if (error instanceof ApiError) return error.code;
  return error instanceof Unreachable ? "unreachable" : "app_error";
}

export function createMissions(
  store: Store,
  api: () => Api,
  files: MissionFiles,
  senders?: Senders,
): Missions {
  /** Les missions dont la réservation est en train d'être demandée. */
  const asking = new Set<string>();

  function forgetAsked(asked: Asked): void {
    try {
      store.unask(asked);
    } catch {
      // Elle sera redemandée, et refusée de nouveau.
    }
  }

  /** Envoie la demande déjà notée, et garde la réservation que le serveur rend. */
  async function claim(client: Api, session: Session, asked: Asked, info: MissionInfo): Promise<void> {
    const { missionId, pseudo, key } = asked;
    const { reservationId, token } = await client
      .reserve(missionId, session.token, key)
      .catch((error: unknown) => {
        // Le serveur ne connaît plus la session : se reconnecter.
        if (errorCode(error) === "session_required") store.setSession(null);
        else if (error instanceof ApiError && REFUSED.includes(error.status)) forgetAsked(asked);
        throw error;
      });
    // Une autre demande avec la même clé a pu aboutir pendant celle-ci.
    if (store.find(missionId)) return;
    try {
      store.keep({ missionId, reservationId, token, pseudo, ...info, recordings: [] });
    } catch (error) {
      // Sans jeton gardé, la rue resterait prise pour toujours : on la rend.
      await client.abandon(missionId, token).catch(() => {});
      throw error;
    }
  }

  /** Les demandes sans réponse de la personne connectée, sur ce serveur. */
  const unanswered = ({ server, pseudo }: Session) =>
    store.get().asked.filter((asked) => asked.server === server && asked.pseudo === pseudo);

  return {
    async reserve(missionId) {
      if (store.find(missionId)) return;
      // E06-REQ-06 : on réserve connecté.
      const session = sessionOf(store.get());
      if (!session) throw new ApiError(401, "session_required");
      const client = api();
      asking.add(missionId);
      try {
        // Le nom et le tracé d'abord : s'ils manquent, rien n'est réservé.
        const { state: _, ...info } = await client.mission(missionId);
        let asked = unanswered(session).find((other) => other.missionId === missionId);
        if (!asked) {
          const { server, pseudo } = session;
          asked = { server, pseudo, missionId, key: newKey() };
          // La clé d'abord : sans elle, une réponse perdue laisserait la rue prise.
          store.ask(asked);
        }
        await claim(client, session, asked, info);
      } finally {
        asking.delete(missionId);
      }
    },

    async recover() {
      const session = sessionOf(store.get());
      if (!session) return;
      for (const asked of unanswered(session)) {
        const { missionId } = asked;
        if (asking.has(missionId)) continue;
        asking.add(missionId);
        try {
          const client = api();
          const { state, ...info } = await client.mission(missionId);
          // Réservée, peut-être par cette demande : le serveur le dira. Libre, elle n'est jamais
          // arrivée ; en calcul ou faite, la rue n'est pas à ce téléphone.
          if (state === "reserved") await claim(client, session, asked, info);
          else if (state !== null) forgetAsked(asked);
        } catch (error) {
          if (error instanceof ApiError && error.status === 404) forgetAsked(asked);
          // Sans réponse, tout attend le prochain tour.
        } finally {
          asking.delete(missionId);
        }
      }
    },

    async abandon(missionId) {
      const held = store.find(missionId);
      if (!held) return;
      await senders?.cancel(missionId);
      try {
        await api().abandon(missionId, held.token);
      } catch (error) {
        if (!(error instanceof ApiError && GONE.includes(error.status))) throw error;
        // La vidéo vient d'arriver : la rue est en calcul, la prochaine synchronisation le dira.
        // Une réservation perdue, elle, ne passera plus en calcul : elle s'abandonne.
        const isSending = held.recordings.some((recording) => recording.upload);
        if (error.status === 409 && isSending && !held.isLost) {
          throw error;
        }
      }
      store.forget(missionId);
      files.deleteMission(missionId);
    },
  };
}
