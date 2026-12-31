/** Ce que tous les écrans partagent. */
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";

import type { Accounts } from "../logic/accounts.ts";
import type { Api } from "../logic/api.ts";
import type { Missions } from "../logic/missions.ts";
import type { Notices } from "../logic/notices.ts";
import type { Lang, Theme } from "../logic/preferences.ts";
import type { Store } from "../logic/store.ts";
import type { Uploads } from "../logic/uploads.ts";
import type { Texts } from "./texts.ts";
import type { Colors } from "./theme.ts";

export interface Ui {
  t: Texts;
  lang: Lang;
  scheme: Theme;
  /** La langue réglée sur le téléphone, par exemple `fr-FR`. */
  locale: string;
  colors: Colors;
  insets: { top: number; bottom: number };
  store: Store;
  missions: Missions;
  accounts: Accounts;
  uploads: Uploads;
  notices: Notices;
  /** Le client du serveur saisi. */
  api(): Api;
  /** L'écran visible prend le retour d'Android ; il rend `true` s'il s'en occupe. */
  onBack(handler: () => boolean): () => void;
}

export const UiContext = createContext<Ui | null>(null);

export const useUi = () => useContext(UiContext)!;

export function useStored() {
  const { store } = useUi();
  return useSyncExternalStore(store.subscribe, store.get);
}

/** Les envois en cours. */
export function useLive() {
  const { uploads } = useUi();
  return useSyncExternalStore(uploads.subscribe, uploads.live);
}

export type ServerStatus = "checking" | "online" | "offline";

/** Interroge le serveur tant que `active`, toutes les 10 secondes. */
export function useServerStatus(active: boolean): ServerStatus {
  const { api } = useUi();
  const { server } = useStored();
  const [status, setStatus] = useState<ServerStatus>("checking");
  useEffect(() => {
    if (!active || !server) return;
    let live = true;
    const check = () =>
      api()
        .ping()
        .then(
          () => live && setStatus("online"),
          () => live && setStatus("offline"),
        );
    check();
    const timer = setInterval(check, 10_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [active, server, api]);
  return status;
}
