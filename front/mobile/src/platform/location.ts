/** La position pendant que la caméra est ouverte (E02-REQ-15). Sans autorisation ou sans GPS,
 * rien : on filme quand même. */
import * as Location from "expo-location";
import { useEffect, useRef } from "react";

import type { Place } from "../logic/filming.ts";

export function usePlace(isAllowed: boolean) {
  const place = useRef<Place | null>(null);
  useEffect(() => {
    if (!isAllowed) return;
    let isOpen = true;
    let subscription: Location.LocationSubscription | null = null;
    (async () => {
      const { granted } = await Location.requestForegroundPermissionsAsync();
      if (!granted || !isOpen) return;
      subscription = await Location.watchPositionAsync(
        // Aucune demande d'activer la position par le réseau : on est hors connexion.
        { accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false },
        ({ coords: { latitude, longitude } }) => {
          place.current = { latitude, longitude };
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
