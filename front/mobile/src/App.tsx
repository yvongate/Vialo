/** L'application : ce que les écrans partagent, les trois onglets et l'écran du dessus. */
import { useFonts } from "expo-font";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppState, BackHandler, StatusBar, StyleSheet, useColorScheme, View } from "react-native";

import { getLocale, getInsets } from "../modules/vialo-system/index.ts";
import { onUploadEvent } from "../modules/vialo-upload/index.ts";
import { createAccounts } from "./logic/accounts.ts";
import { toFilm } from "./logic/format.ts";
import { createMissions } from "./logic/missions.ts";
import {
  back,
  closeOver as closed,
  openAbove,
  openOver,
  type Over,
  type Route,
  showTab,
  type SignMode,
  startRoute,
  type Tab,
} from "./logic/navigation.ts";
import { openNotice, parseNoticeData, shouldOffer } from "./logic/notices.ts";
import { langOf, themeOf } from "./logic/preferences.ts";
import type { Direction } from "./logic/types.ts";
import { videoFiles } from "./platform/files.ts";
import { onNoticeOpened } from "./platform/notifications.ts";
import { api, notices, store, uploads } from "./platform/services.ts";
import { TabBar } from "./ui/components/TabBar.tsx";
import { VMark } from "./ui/components/VMark.tsx";
import { type Ui, UiContext } from "./ui/context.ts";
import { AboutScreen } from "./ui/screens/AboutScreen.tsx";
import { AccountScreen } from "./ui/screens/AccountScreen.tsx";
import { AddressScreen } from "./ui/screens/AddressScreen.tsx";
import { AppearanceScreen } from "./ui/screens/AppearanceScreen.tsx";
import { Gestures } from "./ui/screens/BeforeFilming.tsx";
import { CameraScreen } from "./ui/screens/CameraScreen.tsx";
import { DeletionScreen } from "./ui/screens/DeletionScreen.tsx";
import { IntroScreen } from "./ui/screens/IntroScreen.tsx";
import { LanguageScreen } from "./ui/screens/LanguageScreen.tsx";
import { MapScreen } from "./ui/screens/MapScreen.tsx";
import { MissionsScreen } from "./ui/screens/MissionsScreen.tsx";
import { NoticeOfferScreen } from "./ui/screens/NoticeOfferScreen.tsx";
import { NoticesScreen } from "./ui/screens/NoticesScreen.tsx";
import { SettingsScreen } from "./ui/screens/SettingsScreen.tsx";
import { SignScreen } from "./ui/screens/SignScreen.tsx";
import { TrackingScreen } from "./ui/screens/TrackingScreen.tsx";
import { TEXTS } from "./ui/texts.ts";
import { fonts, palettes } from "./ui/theme.ts";

export function App() {
  const [isLoaded, error] = useFonts({
    [fonts.regular]: require("../../fonts/Barlow-Regular.ttf"),
    [fonts.medium]: require("../../fonts/Barlow-Medium.ttf"),
    [fonts.semibold]: require("../../fonts/Barlow-SemiBold.ttf"),
    [fonts.display]: require("../../fonts/BarlowSemiCondensed-Bold.ttf"),
  });
  // Sans les polices, l'application reste utilisable avec celle du téléphone.
  return isLoaded || error ? <Root /> : <Splash />;
}

/** Le temps de lire les polices, la suite de l'écran de démarrage : le V seul sur fond nuit. */
function Splash() {
  return (
    <View style={styles.splash}>
      <StatusBar barStyle="light-content" />
      <VMark width={118} />
    </View>
  );
}

function Root() {
  const phoneScheme = useColorScheme();
  const [locale] = useState(getLocale);
  const [insets, setInsets] = useState({ top: StatusBar.currentHeight ?? 0, bottom: 0 });
  const [missions] = useState(() => createMissions(store, api, videoFiles, uploads));
  const [accounts] = useState(() => createAccounts(store, api, videoFiles, uploads));
  const [route, setRoute] = useState<Route>(() => {
    const { server, seen } = store.get();
    return startRoute(server, seen.intro);
  });
  const [held, setHeld] = useState(() => store.get().held);
  const [prefs, setPrefs] = useState(() => store.get().prefs);
  const lang = langOf(prefs, locale);
  const scheme = themeOf(prefs, phoneScheme);
  const [isVisiting, setVisiting] = useState(false);
  /** La rue qu'une notification touchée demande à visiter. */
  const [visit, setVisit] = useState<string | null>(null);

  useEffect(
    () =>
      store.subscribe(() => {
        setHeld(store.get().held);
        setPrefs(store.get().prefs);
      }),
    [],
  );
  useEffect(() => {
    getInsets().then(setInsets, () => {});
  }, []);

  // Les envois continuent hors de l'écran : leurs nouvelles arrivent du module.
  useEffect(() => onUploadEvent((event) => void uploads.handle(event).catch(() => {})), []);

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
  }, []);

  // Une notification touchée ouvre sa rue, ou la raison du refus (E08-REQ-12).
  useEffect(
    () =>
      onNoticeOpened((data) => {
        const notice = parseNoticeData(data);
        if (!notice) return;
        const opened = openNotice(current.current, notice);
        setRoute(opened.route);
        if (opened.visit) setVisit(opened.visit);
      }),
    [],
  );

  // La première rue filmée, on propose les notifications, une fois la caméra fermée (E08-REQ-11).
  const isOfferDue = shouldOffer(useSyncExternalStore(store.subscribe, store.get));
  const offered = useRef(false);
  useEffect(() => {
    if (!isOfferDue || route.over || offered.current) return;
    offered.current = true;
    setRoute(openOver(route, { name: "offer" }));
  }, [isOfferDue, route]);

  // Ce qui attend part quand le serveur répond : au retour dans l'application, après un tournage,
  // puis toutes les 10 secondes. Une réservation restée sans réponse est redemandée.
  const isFilming = route.over?.name === "camera";
  useEffect(() => {
    const sync = () => {
      void missions.recover().catch(() => {});
      void uploads.sync().catch(() => {});
    };
    // L'autorisation a pu changer dans les réglages du téléphone.
    const wake = () => {
      sync();
      void notices.watch().catch(() => {});
      void notices.announce();
    };
    wake();
    const timer = setInterval(sync, 10_000);
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") wake();
    });
    return () => {
      clearInterval(timer);
      listener.remove();
    };
  }, [isFilming, missions]);

  const ui = useMemo<Ui>(
    () => ({
      t: TEXTS[lang],
      lang,
      scheme,
      locale,
      colors: palettes[scheme],
      insets,
      store,
      missions,
      accounts,
      uploads,
      notices,
      api,
      onBack,
    }),
    [lang, scheme, locale, insets, missions, accounts, onBack],
  );

  const { tab, over } = route;
  const select = (next: Tab) => setRoute(showTab(next));
  const openAddress = () => setRoute(openOver(current.current, { name: "address" }));
  const openSign = (mode: SignMode, missionId: string | null) =>
    setRoute(openOver(current.current, { name: "sign", mode, missionId }));
  const signToReserve = (missionId: string) => openSign("signup", missionId);
  const openFromSettings = (next: Over) => setRoute(openAbove(current.current, next));
  const closeOver = useCallback(() => setRoute(closed(current.current)), []);
  function leaveIntro() {
    try {
      store.markSeen("intro");
    } catch {
      // La présentation reviendra au prochain lancement.
    }
    setRoute(startRoute(store.get().server, true));
  }
  const film = (missionId: string, direction: Direction) =>
    setRoute(openOver(current.current, { name: "camera", missionId, direction }));
  const isVisitShown = isVisiting && tab === "map" && !over;
  const isDarkBehind = scheme === "dark" || over?.name === "camera" || isVisitShown;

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
              onSignIn={signToReserve}
              isVisiting={isVisiting}
              onVisit={setVisiting}
              visit={visit}
              onVisitOpened={() => setVisit(null)}
            />
          </View>
          {tab === "missions" && !over && (
            <MissionsScreen
              onFilm={film}
              onOpenMap={() => select("map")}
              onTrack={(missionId) => setRoute(openOver(current.current, { name: "tracking", missionId }))}
            />
          )}
          {tab === "account" && !over && (
            <AccountScreen
              onSign={(mode) => openSign(mode, null)}
              onOpenSettings={() => setRoute(openOver(current.current, { name: "settings", page: "list" }))}
            />
          )}
          {!isVisitShown && <TabBar tab={tab} badge={toFilm(held)} onSelect={select} />}
        </View>
        {over && (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: ui.colors.bg }]}>
            {over.name === "intro" && <IntroScreen onDone={leaveIntro} />}
            {over.name === "address" && <AddressScreen onDone={closeOver} />}
            {over.name === "offer" && <NoticeOfferScreen onDone={closeOver} />}
            {over.name === "settings" && over.page === "list" && (
              <SettingsScreen onOpen={openFromSettings} onClose={closeOver} />
            )}
            {over.name === "settings" && over.page === "notifications" && <NoticesScreen onClose={closeOver} />}
            {over.name === "settings" && over.page === "language" && <LanguageScreen onClose={closeOver} />}
            {over.name === "settings" && over.page === "appearance" && (
              <AppearanceScreen onClose={closeOver} />
            )}
            {over.name === "settings" && over.page === "gestures" && (
              <Gestures title={ui.t.goodHabits} onDone={closeOver} onClose={closeOver} />
            )}
            {over.name === "settings" && over.page === "about" && <AboutScreen onClose={closeOver} />}
            {over.name === "sign" && (
              <SignScreen mode={over.mode} missionId={over.missionId} onClose={closeOver} />
            )}
            {over.name === "deletion" && <DeletionScreen onClose={closeOver} />}
            {over.name === "camera" && (
              <CameraScreen missionId={over.missionId} direction={over.direction} onClose={closeOver} />
            )}
            {over.name === "tracking" && (
              <TrackingScreen
                missionId={over.missionId}
                onClose={closeOver}
                onOpenMap={() => select("map")}
                onFilm={film}
                onSignIn={signToReserve}
              />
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
  splash: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: palettes.immersive.bg },
});
