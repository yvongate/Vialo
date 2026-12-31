/** Réserver et abandonner (E02-REQ-03, E02-REQ-14) : l'API, puis la mémoire du téléphone. */
import { type Api, ApiError, Unreachable } from "./api.ts";
import { sessionOf, type Store } from "./store.ts";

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
  abandon(missionId: string): Promise<void>;
}

/** Réponses qui disent que la réservation n'est déjà plus à ce téléphone. */
const GONE = [403, 404, 409];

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
  return {
    async reserve(missionId) {
      if (store.find(missionId)) return;
      // E06-REQ-06 : on réserve connecté.
      const session = sessionOf(store.get());
      if (!session) throw new ApiError(401, "session_required");
      const client = api();
      // Le nom et le tracé d'abord : s'ils manquent, rien n'est réservé.
      const info = await client.mission(missionId);
      const { reservationId, token } = await client
        .reserve(missionId, session.token)
        .catch((error: unknown) => {
          // Le serveur ne connaît plus la session : se reconnecter.
          if (errorCode(error) === "session_required") store.setSession(null);
          throw error;
        });
      try {
        const { pseudo } = session;
        store.keep({ missionId, reservationId, token, pseudo, ...info, recordings: [] });
      } catch (error) {
        // Sans jeton gardé, la rue resterait prise pour toujours : on la rend.
        await client.abandon(missionId, token).catch(() => {});
        throw error;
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
