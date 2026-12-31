/** Créer un compte, se connecter, retrouver l'accès avec un code, se déconnecter (E06) : l'API,
 * puis la mémoire du téléphone.
 * Le mot de passe passe à l'API et n'est gardé nulle part. */
import type { Api } from "./api.ts";
import { sessionOf, type Store } from "./store.ts";

export interface Accounts {
  create(pseudo: string, password: string): Promise<void>;
  signIn(pseudo: string, password: string): Promise<void>;
  /** Choisit un nouveau mot de passe avec un code de secours, et ouvre la session. */
  resetPassword(pseudo: string, code: string, password: string): Promise<void>;
  signOut(): Promise<void>;
}

/** Les chiffres saisis d'un code de secours, sans les espaces ni le reste. */
export const codeDigits = (typed: string): string => typed.replace(/[^0-9]/g, "").slice(0, 6);

/** « 418207 » s'affiche « 418 207 ». */
export const formatCode = (typed: string): string =>
  codeDigits(typed).replace(/^([0-9]{3})([0-9])/, "$1 $2");

export function createAccounts(store: Store, api: () => Api): Accounts {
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
  };
}
