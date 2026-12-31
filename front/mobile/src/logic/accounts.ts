/** Créer un compte, se connecter, se déconnecter (E06) : l'API, puis la mémoire du téléphone.
 * Le mot de passe passe à l'API et n'est gardé nulle part. */
import type { Api } from "./api.ts";
import { sessionOf, type Store } from "./store.ts";

export interface Accounts {
  create(pseudo: string, password: string): Promise<void>;
  signIn(pseudo: string, password: string): Promise<void>;
  signOut(): Promise<void>;
}

export function createAccounts(store: Store, api: () => Api): Accounts {
  return {
    create: (pseudo, password) => api().createAccount(pseudo, password),
    async signIn(pseudo, password) {
      const server = store.get().server!;
      const session = await api().openSession(pseudo, password);
      store.setSession({ server, ...session });
    },
    async signOut() {
      const session = sessionOf(store.get());
      // Le téléphone d'abord : on se déconnecte même sans serveur.
      store.setSession(null);
      // Sans réponse, la session reste ouverte sur le serveur, mais plus personne n'a son jeton.
      if (session) await api().closeSession(session.token).catch(() => {});
    },
  };
}
