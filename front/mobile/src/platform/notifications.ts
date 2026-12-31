/** Les notifications, créées par le téléphone lui-même : aucun jeton, aucun envoi par Internet
 * (AD-12). */
import * as Notifications from "expo-notifications";

import type { NotificationPort } from "../logic/notices.ts";

const CHANNEL = "rues";

// Sans cela, une notification créée application ouverte ne se montre pas.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

export function createNotificationPort(channelName: () => string): NotificationPort {
  /** Android 13 ne pose sa question qu'une fois un canal créé. */
  const openChannel = () =>
    Notifications.setNotificationChannelAsync(CHANNEL, {
      name: channelName(),
      importance: Notifications.AndroidImportance.DEFAULT,
    });

  return {
    isAllowed: async () => (await Notifications.getPermissionsAsync()).granted,
    async request() {
      await openChannel();
      const before = await Notifications.getPermissionsAsync();
      if (before.granted) return "granted";
      if (!before.canAskAgain) return "blocked";
      return (await Notifications.requestPermissionsAsync()).granted ? "granted" : "refused";
    },
    async show({ id, title, body, data }) {
      await openChannel();
      await Notifications.scheduleNotificationAsync({
        identifier: id,
        content: { title, body, data: { ...data } },
        // Tout de suite, dans ce canal.
        trigger: { channelId: CHANNEL },
      });
    },
  };
}

/** Une notification touchée, application ouverte ou fermée. Rend de quoi arrêter d'écouter. */
export function onNoticeOpened(handle: (data: unknown) => void): () => void {
  const handled = new Set<string>();
  const open = (response: Notifications.NotificationResponse | null) => {
    if (!response) return;
    const { date, request } = response.notification;
    const key = `${request.identifier}@${date}`;
    if (handled.has(key)) return;
    handled.add(key);
    Notifications.clearLastNotificationResponse();
    handle(request.content.data);
  };
  const listener = Notifications.addNotificationResponseReceivedListener(open);
  // Celle qui a ouvert l'application.
  open(Notifications.getLastNotificationResponse());
  return () => listener.remove();
}
