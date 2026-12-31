/** La page de la carte du serveur, dans une WebView (E02-REQ-02 et 03), et la visite d'une rue
 * qu'elle ouvre (E04). */
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";

import { hostOf, isFromServer, isVisit, pageUrl, visitUrl } from "../../logic/address.ts";
import { createBridge } from "../../logic/bridge.ts";
import { Button } from "../components/Button.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { Icon } from "../components/Icon.tsx";
import { Txt } from "../components/Txt.tsx";
import { useStored, useUi } from "../context.ts";
import { palettes, space } from "../theme.ts";

export interface MapScreenProps {
  isActive: boolean;
  onOpenMissions: () => void;
  onOpenAddress: () => void;
  /** La page demande à réserver sans session ouverte. */
  onSignIn: (missionId: string) => void;
  /** La page montre la visite d'une rue : sombre, sans les onglets. */
  isVisiting: boolean;
  onVisit: (isVisiting: boolean) => void;
  /** Une rue à visiter, demandée hors de la page (une notification touchée). */
  visit: string | null;
  onVisitOpened: () => void;
}

// Ses types donnent `never` à ses propriétés quand son paramètre reste par défaut.
const Web = WebView<object>;
type Web = WebView<object>;

/** `pages` : le serveur répond, mais sa page manque. */
type Load = "checking" | "ready" | "offline" | "pages";

export function MapScreen({
  isActive,
  onOpenMissions,
  onOpenAddress,
  onSignIn,
  isVisiting,
  onVisit,
  visit,
  onVisitOpened,
}: MapScreenProps) {
  const { t, lang, scheme, colors, insets, store, missions, api, onBack } = useUi();
  const { server, held } = useStored();
  const [load, setLoad] = useState<Load>("checking");
  const [attempt, setAttempt] = useState(0);
  // La page reçoit la langue et le thème dans son adresse : elle se recharge pour les suivre
  // quand on la voit, jamais pendant une visite.
  const [look, setLook] = useState({ lang, scheme });
  if (isActive && !isVisiting && (look.lang !== lang || look.scheme !== scheme)) {
    setLook({ lang, scheme });
  }
  const web = useRef<Web>(null);
  const canGoBack = useRef(false);
  const openMissions = useRef(onOpenMissions);
  openMissions.current = onOpenMissions;
  const signIn = useRef(onSignIn);
  signIn.current = onSignIn;
  /** La rue à visiter attend que la page soit là ; `loaded` : l'adresse de la page affichée. */
  const asked = useRef<string | null>(null);
  const loaded = useRef<string | null>(null);

  const bridge = useMemo(
    () =>
      createBridge({
        store,
        missions,
        post: (message) => web.current?.postMessage(JSON.stringify(message)),
        openMissions: () => openMissions.current(),
        signIn: (missionId) => signIn.current(missionId),
      }),
    [store, missions],
  );
  useEffect(() => bridge.close, [bridge]);

  useEffect(() => {
    if (!server) return;
    let live = true;
    canGoBack.current = false;
    setLoad("checking");
    api()
      .ping()
      .then(
        () => live && setLoad("ready"),
        () => live && setLoad("offline"),
      );
    return () => {
      live = false;
    };
  }, [server, attempt, api]);

  // Revenir sur la carte après un échec réessaie : le Wi-Fi est peut-être revenu.
  useEffect(() => {
    if (isActive && (load === "offline" || load === "pages")) setAttempt((n) => n + 1);
  }, [isActive]);

  // Sans page affichée, il n'y a plus de visite.
  useEffect(() => {
    if (load !== "ready") {
      loaded.current = null;
      onVisit(false);
    }
  }, [load, onVisit]);

  const url = server ? pageUrl(server, look.lang, look.scheme) : null;

  /** La visite demandée s'ouvre depuis la page : le retour ramène à la carte, comme d'habitude. */
  function openAsked() {
    if (!server || !asked.current || loaded.current !== url) return;
    const address = visitUrl(server, asked.current, look.lang, look.scheme);
    web.current?.injectJavaScript(`location.assign(${JSON.stringify(address)});true;`);
    asked.current = null;
  }
  useEffect(() => {
    if (!visit) return;
    asked.current = visit;
    onVisitOpened();
    openAsked();
  }, [visit]);

  // La fiche ouverte et la visite sont des entrées de l'historique de la page : le retour les ferme.
  useEffect(() => {
    if (!isActive) return;
    return onBack(() => {
      if (!canGoBack.current) return false;
      web.current?.goBack();
      return true;
    });
  }, [isActive, onBack]);

  const frame = [styles.screen, { backgroundColor: colors.bg, paddingTop: insets.top }];
  if (!server) return <View style={frame} />;

  if (load === "checking") {
    return (
      <View style={[frame, styles.center]}>
        <ActivityIndicator color={colors.text} />
        <Txt variant="detail" tone="textDim">
          {t.mapLoading}
        </Txt>
      </View>
    );
  }

  if (load !== "ready" || !url) {
    return (
      <View style={frame}>
        <View style={styles.panel}>
          <EmptyState
            art={<Icon name="wifiOff" color={colors.text} />}
            title={load === "pages" ? t.mapPagesTitle : t.mapOfflineTitle}
            body={load === "pages" ? t.mapPagesBody : t.mapOfflineBody(hostOf(server))}
          >
            {held.length > 0 && (
              <Button label={t.mapFilm} variant="film" onPress={onOpenMissions} />
            )}
            <View style={styles.row}>
              <View style={styles.half}>
                <Button label={t.retry} variant="second" onPress={() => setAttempt((n) => n + 1)} />
              </View>
              <View style={styles.half}>
                <Button label={t.mapAddress} variant="second" onPress={onOpenAddress} />
              </View>
            </View>
          </EmptyState>
        </View>
      </View>
    );
  }

  // La visite est sombre dans les deux thèmes, et ses commandes restent au-dessus du bas.
  const visitFrame = isVisiting && { backgroundColor: palettes.dark.bg, paddingBottom: insets.bottom };

  return (
    <View style={[frame, visitFrame]}>
      <Web
        // Une page neuve : le retour ne doit pas revenir à celle de l'ancienne langue.
        key={url}
        ref={web}
        source={{ uri: url }}
        // Toute autre adresse (les crédits de la carte) s'ouvre dans le navigateur.
        originWhitelist={[server]}
        onMessage={({ nativeEvent }) => {
          if (isFromServer(nativeEvent.url, server)) bridge.receive(nativeEvent.data);
        }}
        onNavigationStateChange={(navigation) => {
          canGoBack.current = navigation.canGoBack;
          onVisit(isVisit(navigation.url, server));
        }}
        onLoad={() => {
          loaded.current = url;
          openAsked();
        }}
        onError={() => setLoad("offline")}
        onHttpError={({ nativeEvent }) => setLoad(nativeEvent.statusCode === 503 ? "pages" : "offline")}
        onRenderProcessGone={() => setAttempt((n) => n + 1)}
        allowFileAccess={false}
        overScrollMode="never"
        setBuiltInZoomControls={false}
        style={{ backgroundColor: isVisiting ? palettes.dark.bg : colors.bg }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { alignItems: "center", justifyContent: "center", gap: space[3] },
  panel: { flex: 1, padding: space[6] },
  row: { flexDirection: "row", gap: space[2] },
  half: { flex: 1 },
});
