/** La position pendant que la caméra est ouverte (E02-REQ-15), et la distance marchée (AD-11).
 * Sans autorisation ou sans GPS, rien : on filme quand même. */
import * as Location from "expo-location";
import { useEffect, useRef } from "react";

import type { Fix } from "../logic/distance.ts";
import type { Place } from "../logic/filming.ts";

export function usePlace(isAllowed: boolean, onFix: (fix: Fix) => void) {
  const place = useRef<Place | null>(null);
  const listener = useRef(onFix);
  listener.current = onFix;
  useEffect(() => {
    if (!isAllowed) return;
    let isOpen = true;
    let subscription: Location.LocationSubscription | null = null;
    (async () => {
      const { granted } = await Location.requestForegroundPermissionsAsync();
      if (!granted || !isOpen) return;
      subscription = await Location.watchPositionAsync(
        // Aucune demande d'activer la position par le réseau : on est hors connexion.
        // Sans ces deux intervalles, Android ne donnerait une position que tous les 50 mètres.
        {
          accuracy: Location.Accuracy.High,
          timeInterval: 1000,
          distanceInterval: 0,
          mayShowUserSettingsDialog: false,
        },
        ({ coords: { latitude, longitude, accuracy }, timestamp }) => {
          place.current = { latitude, longitude };
          listener.current({ latitude, longitude, accuracyM: accuracy, timeMs: timestamp });
        },
      );
      if (!isOpen) subscription.remove();
    })().catch(() => {});
    return () => {
      isOpen = false;
      subscription?.remove();
    };
  }, [isAllowed]);
  return place;
}
