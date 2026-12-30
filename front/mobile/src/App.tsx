/** L'application : ce que les écrans partagent, les trois onglets et l'écran du dessus. */
import { useFonts } from "expo-font";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, StatusBar, StyleSheet, useColorScheme, View } from "react-native";

import { getLocale, getInsets } from "../modules/vialo-system/index.ts";
import { createApi } from "./logic/api.ts";
import { toFilm } from "./logic/format.ts";
import { createMissions } from "./logic/missions.ts";
import { back, openOver, type Route, showTab, startRoute, type Tab } from "./logic/navigation.ts";
import { createStore } from "./logic/store.ts";
import { stateStorage, videoFiles } from "./platform/files.ts";
import { TabBar } from "./ui/components/TabBar.tsx";
import { type Ui, UiContext } from "./ui/context.ts";
import { AccountScreen } from "./ui/screens/AccountScreen.tsx";
import { AddressScreen } from "./ui/screens/AddressScreen.tsx";
import { CameraScreen } from "./ui/screens/CameraScreen.tsx";
import { MapScreen } from "./ui/screens/MapScreen.tsx";
import { MissionsScreen } from "./ui/screens/MissionsScreen.tsx";
import { chooseLang, TEXTS } from "./ui/texts.ts";
import { fonts, palettes } from "./ui/theme.ts";

export function App() {
  const [isLoaded, error] = useFonts({
    [fonts.regular]: require("../../fonts/Barlow-Regular.ttf"),
    [fonts.medium]: require("../../fonts/Barlow-Medium.ttf"),
    [fonts.semibold]: require("../../fonts/Barlow-SemiBold.ttf"),
    [fonts.display]: require("../../fonts/BarlowSemiCondensed-Bold.ttf"),
  });
  // Sans les polices, l'application reste utilisable avec celle du téléphone.
  return isLoaded || error ? <Root /> : null;
}

function Root() {
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const [lang] = useState(() => chooseLang(getLocale()));
  const [insets, setInsets] = useState({ top: StatusBar.currentHeight ?? 0, bottom: 0 });
  const [store] = useState(() => createStore(stateStorage));
  const [api] = useState(
    () => () => createApi(store.get().server!, (url, init) => fetch(url, init)),
  );
  const [missions] = useState(() => createMissions(store, api, videoFiles));
  const [route, setRoute] = useState<Route>(() => startRoute(store.get().server));
  const [held, setHeld] = useState(() => store.get().held);

  useEffect(() => store.subscribe(() => setHeld(store.get().held)), [store]);
  useEffect(() => {
    getInsets().then(setInsets, () => {});
  }, []);

  const current = useRef(route);
  current.current = route;
  const handler = useRef<(() => boolean) | null>(null);
  const onBack = useCallback<Ui["onBack"]>((next) => {
    handler.current = next;
    return () => {
      if (handler.current === next) handler.current = null;
    };
  }, []);
  useEffect(() => {
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      if (handler.current?.()) return true;
      const previous = back(current.current, store.get().server);
      if (previous) setRoute(previous);
      return previous !== null;
    });
    return () => listener.remove();
  }, [store]);

  const ui = useMemo<Ui>(
    () => ({
      t: TEXTS[lang],
      lang,
      scheme,
      colors: palettes[scheme],
      insets,
      store,
      missions,
      api,
      onBack,
    }),
    [lang, scheme, insets, store, missions, api, onBack],
  );

  const { tab, over } = route;
  const select = (next: Tab) => setRoute(showTab(next));
  const openAddress = () => setRoute(openOver(current.current, { name: "address" }));
  const closeOver = () => setRoute({ ...current.current, over: null });
  const isDarkBehind = scheme === "dark" || over?.name === "camera";

  return (
    <UiContext.Provider value={ui}>
      <StatusBar barStyle={isDarkBehind ? "light-content" : "dark-content"} />
      <View style={[styles.fill, { backgroundColor: ui.colors.bg }]}>
        {/* Sous un écran du dessus, le lecteur d'écran ne voit plus les onglets. */}
        <View style={styles.fill} importantForAccessibility={over ? "no-hide-descendants" : "auto"}>
          {/* La carte reste chargée quand on change d'onglet. */}
          <View style={[styles.fill, tab !== "map" && styles.hidden]}>
            <MapScreen
              isActive={tab === "map" && !over}
              onOpenMissions={() => select("missions")}
              onOpenAddress={openAddress}
            />
          </View>
          {tab === "missions" && !over && (
            <MissionsScreen
              onFilm={(missionId) => setRoute(openOver(current.current, { name: "camera", missionId }))}
              onOpenMap={() => select("map")}
            />
          )}
          {tab === "account" && !over && <AccountScreen onOpenAddress={openAddress} />}
          <TabBar tab={tab} badge={toFilm(held)} onSelect={select} />
        </View>
        {over && (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: ui.colors.bg }]}>
            {over.name === "address" ? (
              <AddressScreen onDone={closeOver} />
            ) : (
              <CameraScreen missionId={over.missionId} onClose={closeOver} />
            )}
          </View>
        )}
      </View>
    </UiContext.Provider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: "none" },
});
