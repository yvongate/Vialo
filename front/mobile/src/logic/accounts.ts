/** Créer un compte, se connecter, retrouver l'accès avec un code, se déconnecter, supprimer son
 * compte (E06) : l'API, puis la mémoire du téléphone.
 * Le mot de passe passe à l'API et n'est gardé nulle part. */
import { type Api, ApiError } from "./api.ts";
import { errorCode, type MissionFiles } from "./missions.ts";
import { belongsTo, sessionOf, type Store } from "./store.ts";
import type { Uploads } from "./uploads.ts";

export interface Accounts {
  create(pseudo: string, password: string): Promise<void>;
  signIn(pseudo: string, password: string): Promise<void>;
  /** Choisit un nouveau mot de passe avec un code de secours, et ouvre la session. */
  resetPassword(pseudo: string, code: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  /** Supprime le compte, puis efface du téléphone sa session, ses réservations et ses vidéos. Sans
   * l'accord du serveur, rien n'est effacé. */
  deleteAccount(password: string): Promise<void>;
}

/** Les chiffres saisis d'un code de secours, sans les espaces ni le reste. */
export const codeDigits = (typed: string): string => typed.replace(/[^0-9]/g, "").slice(0, 6);

/** « 418207 » s'affiche « 418 207 ». */
export const formatCode = (typed: string): string =>
  codeDigits(typed).replace(/^([0-9]{3})([0-9])/, "$1 $2");

export function createAccounts(
  store: Store,
  api: () => Api,
  files: MissionFiles,
  uploads: Pick<Uploads, "cancel" | "hold">,
): Accounts {
  /** Garde la session que le serveur ouvre, avec l'adresse de ce serveur. */
  async function keep(open: () => Promise<{ pseudo: string; token: string }>): Promise<void> {
    const server = store.get().server!;
    store.setSession({ server, ...(await open()) });
  }

  return {
    create: (pseudo, password) => api().createAccount(pseudo, password),
    signIn: (pseudo, password) => keep(() => api().openSession(pseudo, password)),
    resetPassword: (pseudo, code, password) => keep(() => api().resetPassword(pseudo, code, password)),
    async signOut() {
      const session = sessionOf(store.get());
      // Le téléphone d'abord : on se déconnecte même sans serveur.
      store.setSession(null);
      // Sans réponse, la session reste ouverte sur le serveur, mais plus personne n'a son jeton.
      if (session) await api().closeSession(session.token).catch(() => {});
    },
    async deleteAccount(password) {
      const session = sessionOf(store.get());
      if (!session) throw new ApiError(401, "session_required");
      const mine = () => store.get().held.filter((mission) => belongsTo(mission, session.pseudo));
      // Rien ne part de ces rues pendant la demande : le serveur va les libérer.
      const releases = mine().map((mission) => uploads.hold(mission.missionId));
      try {
        await api()
          .deleteAccount(session.token, password)
          .catch((error: unknown) => {
            if (errorCode(error) === "session_required") store.setSession(null);
            throw error;
          });
        const held = mine().map((mission) => mission.missionId);
        const sent = store.get().sent.filter((mission) => belongsTo(mission, session.pseudo));
        // Les envois d'abord, tant que le téléphone sait lesquels arrêter.
        for (const missionId of held) await uploads.cancel(missionId).catch(() => {});
        store.erase(session.pseudo);
        for (const missionId of [...held, ...sent.map((mission) => mission.missionId)]) {
          try {
            files.deleteMission(missionId);
          } catch {
            // Un dossier qui résiste ne doit pas faire garder les autres.
          }
        }
      } finally {
        for (const release of releases) release();
      }
    },
  };
}
