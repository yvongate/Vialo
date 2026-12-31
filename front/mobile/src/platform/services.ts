/** La mémoire du téléphone, les envois et les annonces : un seul exemplaire, que l'application à
 * l'écran et le réveil en arrière-plan partagent. Deux mémoires s'écraseraient l'une l'autre. */
import { getLocale } from "../../modules/vialo-system/index.ts";
import { uploader } from "../../modules/vialo-upload/index.ts";
import { createApi } from "../logic/api.ts";
import { createNotices, noticeWords } from "../logic/notices.ts";
import { langOf } from "../logic/preferences.ts";
import { createStore } from "../logic/store.ts";
import { createUploads } from "../logic/uploads.ts";
import { TEXTS } from "../ui/texts.ts";
import { backgroundWatch } from "./background.ts";
import { stateStorage, videoFiles } from "./files.ts";
import { createNotificationPort } from "./notifications.ts";

export const store = createStore(stateStorage);
export const api = () => createApi(store.get().server!, (url, init) => fetch(url, init));
export const uploads = createUploads({ store, api, uploader, files: videoFiles });

const texts = () => TEXTS[langOf(store.get().prefs, getLocale())];

export const notices = createNotices({
  store,
  port: createNotificationPort(() => texts().notices.channel),
  watcher: backgroundWatch(() => notices.check()),
  refresh: () => uploads.check(),
  words: (notice) => noticeWords(notice, texts()),
});

// Chaque changement peut apporter un résultat.
store.subscribe(() => void notices.announce());
