/** Avant la caméra (E08-REQ-03 à 06) : les quatre gestes et les deux accès à la première fois,
 * puis la place et la batterie. Renoncer ne touche pas à la réservation. */
import { useCallback, useEffect, useState } from "react";
import { AppState, Image, Linking, ScrollView, StatusBar, StyleSheet, View } from "react-native";

import { getResources, openStorageSettings } from "../../../modules/vialo-camera/index.ts";
import { walkMinutes } from "../../logic/format.ts";
import {
  beforeFilming,
  neededBytes,
  type Resources,
  spaceFigures,
  takesLeft,
} from "../../logic/preparation.ts";
import type { Direction, HeldMission, Seen } from "../../logic/types.ts";
import { Button } from "../components/Button.tsx";
import { GestureArt } from "../components/GestureArt.tsx";
import { Header } from "../components/Header.tsx";
import { Icon, type IconName } from "../components/Icon.tsx";
import { IconButton } from "../components/IconButton.tsx";
import { LightStatusBar } from "../components/LightStatusBar.tsx";
import { Screen } from "../components/Screen.tsx";
import { Txt } from "../components/Txt.tsx";
import { useStored, useUi } from "../context.ts";
import { palettes, radius, space } from "../theme.ts";

const dark = palettes.immersive;

export interface BeforeFilmingProps {
  mission: HeldMission;
  direction: Direction;
  /** Rien ne s'oppose au tournage : ouvrir la caméra. */
  onPass: () => void;
  onClose: () => void;
}

export function BeforeFilming({ mission, direction, onPass, onClose }: BeforeFilmingProps) {
  const { store } = useUi();
  const { seen } = useStored();
  /** Ce qui vient d'être lu à l'écran, même si le téléphone plein ne peut pas le noter. */
  const [read, setRead] = useState<Partial<Seen>>({});
  const [resources, setResources] = useState<Resources | null | undefined>(undefined);
  const [isChecking, setChecking] = useState(true);
  const [isBatteryAccepted, setBatteryAccepted] = useState(false);

  const check = useCallback(async () => {
    setChecking(true);
    setResources(await getResources().catch(() => null));
    setChecking(false);
  }, []);
  useEffect(() => {
    void check();
    // Au retour des réglages du stockage, on regarde à nouveau.
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void check();
    });
    return () => listener.remove();
  }, [check]);

  const step = beforeFilming({ seen: { ...seen, ...read }, mission, direction, resources, isBatteryAccepted });
  useEffect(() => {
    if (step === "camera") onPass();
  }, [step]);

  function acknowledge(what: "gestures" | "access") {
    setRead((before) => ({ ...before, [what]: true }));
    try {
      store.markSeen(what);
    } catch {
      // Ce sera montré à nouveau la prochaine fois.
    }
  }

  if (step === "gestures") return <Gestures onDone={() => acknowledge("gestures")} onClose={onClose} />;
  if (step === "access") return <Access onDone={() => acknowledge("access")} onClose={onClose} />;
  if (step === "space" && resources) {
    return (
      <NoRoom
        name={mission.name}
        freeBytes={resources.freeBytes}
        neededBytes={neededBytes(mission, direction)}
        isChecking={isChecking}
        onCheck={() => void check()}
        onClose={onClose}
      />
    );
  }
  if (step === "battery" && resources) {
    return (
      <LowBattery
        percent={resources.batteryPercent!}
        minutes={takesLeft(mission, direction) * walkMinutes(mission.lengthM)}
        onLater={onClose}
        onFilm={() => setBatteryAccepted(true)}
      />
    );
  }
  return <View style={styles.night} />;
}

interface GesturesProps {
  /** « Avant de filmer » ; les réglages montrent les mêmes gestes sous « Bien filmer ». */
  title?: string;
  onDone: () => void;
  onClose: () => void;
}

export function Gestures({ title, onDone, onClose }: GesturesProps) {
  const { t } = useUi();
  return (
    <Screen footer={<Button label={t.understood} onPress={onDone} />}>
      <LightStatusBar />
      <Header title={title ?? t.beforeTitle} onBack={onClose} />
      <Txt variant="title" textBreakStrategy="balanced" accessibilityRole="header">
        {t.gesturesTitle}
      </Txt>
      {t.gestures.map((gesture, i) => (
        <View key={gesture.title} style={styles.gesture} accessible>
          <GestureArt gesture={i} />
          <View style={styles.text}>
            <Txt variant="action">{gesture.title}</Txt>
            <Txt variant="detail" tone="textDim">
              {gesture.body}
            </Txt>
          </View>
        </View>
      ))}
    </Screen>
  );
}

function Access({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const { t, insets } = useUi();
  return (
    <View style={[styles.night, { paddingTop: insets.top + space[3] }]}>
      <StatusBar barStyle="light-content" />
      <IconButton name="close" label={t.close} color={dark.text} style={styles.close} onPress={onClose} />
      <ScrollView contentContainerStyle={styles.access}>
        <Txt variant="title" style={styles.white} accessibilityRole="header">
          {t.accessTitle}
        </Txt>
        <Txt variant="detail" style={styles.dim}>
          {t.accessBody}
        </Txt>
        <Permission icon="video" color={dark.accent} {...t.accessCamera} />
        <Permission icon="pin" color={dark.success} {...t.accessPlace} />
      </ScrollView>
      <View style={[styles.accessFooter, { paddingBottom: insets.bottom + space[5] }]}>
        <Button label={t.accessNext} colors={dark} onPress={onDone} />
      </View>
    </View>
  );
}

interface PermissionProps {
  icon: IconName;
  color: string;
  name: string;
  body: string;
  need: string;
}

function Permission({ icon, color, name, body, need }: PermissionProps) {
  return (
    <View style={styles.permission} accessible>
      <Icon name={icon} color={color} />
      <View style={styles.text}>
        <Txt variant="action" style={styles.white}>
          {name}
        </Txt>
        <Txt variant="detail" style={styles.dim}>
          {body}
        </Txt>
        <Txt variant="tab" isStrong style={styles.white}>
          {need}
        </Txt>
      </View>
    </View>
  );
}

interface NoRoomProps {
  name: string;
  freeBytes: number;
  neededBytes: number;
  isChecking: boolean;
  onCheck: () => void;
  onClose: () => void;
}

/** La place manque : dire combien, et ne pas ouvrir la caméra (E08-REQ-05). */
function NoRoom({ name, freeBytes, neededBytes, isChecking, onCheck, onClose }: NoRoomProps) {
  const { t, colors } = useUi();
  const { free, required, missing } = spaceFigures(freeBytes, neededBytes);
  const figure = (value: number, label: string) => (
    <View style={styles.figure}>
      <Txt variant="subtitle">{`${value} ${t.sizeUnit}`}</Txt>
      <Txt variant="detail" tone="textDim">
        {label}
      </Txt>
    </View>
  );
  return (
    <Screen
      footer={
        <>
          <Button
            label={t.manageStorage}
            onPress={() => void openStorageSettings().catch(() => Linking.openSettings())}
          />
          <Button label={t.checkAgain} variant="ghost" isLoading={isChecking} onPress={onCheck} />
        </>
      }
    >
      <LightStatusBar />
      <Header title={name} onBack={onClose} />
      <View style={[styles.gauge, { backgroundColor: colors.surface }]} accessible>
        <View style={styles.figures}>
          {figure(free, t.freeRoom)}
          {figure(required, t.neededRoom)}
        </View>
        <View style={styles.bar}>
          <View style={[styles.filled, { flex: free, backgroundColor: colors.success }]} />
          <View style={[styles.missing, { flex: missing, borderColor: colors.danger }]} />
        </View>
      </View>
      <Txt variant="title" textBreakStrategy="balanced" accessibilityRole="header" accessibilityLiveRegion="polite">
        {t.missingTitle(missing)}
      </Txt>
      <Txt variant="detail" tone="textDim">
        {t.missingBody}
      </Txt>
    </Screen>
  );
}

interface LowBatteryProps {
  percent: number;
  minutes: number;
  onLater: () => void;
  onFilm: () => void;
}

/** La batterie est faible : prévenir, et laisser filmer quand même (E08-REQ-06). */
function LowBattery({ percent, minutes, onLater, onFilm }: LowBatteryProps) {
  const { t, colors, insets } = useUi();
  return (
    <View style={styles.night}>
      <StatusBar barStyle="light-content" />
      <Image source={require("../../../assets/rue.png")} style={styles.photo} resizeMode="cover" />
      <ScrollView
        style={{ backgroundColor: colors.scrim }}
        contentContainerStyle={[
          styles.centred,
          { paddingTop: insets.top + space[6], paddingBottom: insets.bottom + space[6] },
        ]}
      >
        <View style={[styles.card, { backgroundColor: colors.surfaceFloat }]}>
          <View style={styles.battery} importantForAccessibility="no-hide-descendants">
            <View style={[styles.cell, { borderColor: colors.text }]}>
              <View style={[styles.level, { backgroundColor: colors.danger }]} />
            </View>
            <View style={[styles.pole, { backgroundColor: colors.text }]} />
          </View>
          <Txt variant="title" accessibilityRole="header" accessibilityLiveRegion="assertive">
            {t.batteryTitle(percent)}
          </Txt>
          <Txt variant="detail" tone="textDim">
            {t.batteryBody(minutes)}
          </Txt>
          <Button label={t.filmLater} onPress={onLater} />
          <Button label={t.filmAnyway} variant="ghost" onPress={onFilm} />
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  night: { flex: 1, backgroundColor: dark.bg },
  white: { color: dark.text },
  dim: { color: dark.textDim },
  text: { flex: 1, gap: space[1] / 2 },
  gesture: { flexDirection: "row", alignItems: "center", gap: space[4] },
  close: { marginLeft: space[3] },
  access: { flexGrow: 1, justifyContent: "center", padding: space[5], gap: space[3] },
  accessFooter: { paddingHorizontal: space[5], paddingTop: space[2] },
  permission: {
    flexDirection: "row",
    gap: space[4],
    padding: space[4],
    borderRadius: radius.card,
    backgroundColor: dark.surface,
  },
  gauge: { borderRadius: radius.card, padding: space[5], gap: space[3] },
  figures: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: space[2] },
  figure: { flexDirection: "row", alignItems: "baseline", gap: space[1] },
  bar: { flexDirection: "row", gap: space[1], height: space[4] },
  filled: { borderRadius: space[2] },
  missing: { borderRadius: space[2], borderWidth: 2, borderStyle: "dashed" },
  photo: { position: "absolute", top: 0, left: 0, width: "100%", height: "100%" },
  centred: { flexGrow: 1, justifyContent: "center", paddingHorizontal: space[6] },
  card: { borderRadius: radius.sheet, padding: space[6], gap: space[3] },
  battery: { flexDirection: "row", alignItems: "center", gap: space[1] / 2 },
  cell: { width: 56, height: 32, borderWidth: 3, borderRadius: space[2], padding: space[1] },
  level: { flex: 1, width: space[2], borderRadius: space[1] / 2 },
  pole: { width: space[1], height: space[3], borderRadius: space[1] / 2 },
});
