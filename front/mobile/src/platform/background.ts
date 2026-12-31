/** Le réveil en arrière-plan : Android le donne toutes les 15 minutes au mieux, avec un réseau.
 * L'application à l'écran n'en a pas besoin, elle interroge déjà le serveur. */
import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";

import type { WatchPort } from "../logic/notices.ts";

const TASK = "vialo-nouvelles";

/** À appeler au chargement du code : Android peut le réveiller sans ouvrir d'écran. */
export function backgroundWatch(check: () => Promise<void>): WatchPort {
  TaskManager.defineTask(TASK, async () => {
    try {
      await check();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
  return {
    start: () => BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 15 }),
    stop: () => BackgroundTask.unregisterTaskAsync(TASK),
  };
}
