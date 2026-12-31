/** Clair, sombre ou comme le téléphone, pour l'application et la carte (E08-REQ-09). */
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { Point } from "../../logic/geometry.ts";
import type { Theme } from "../../logic/preferences.ts";
import { Choice } from "../components/Choice.tsx";
import { Header } from "../components/Header.tsx";
import { Screen } from "../components/Screen.tsx";
import { Strokes } from "../components/Strokes.tsx";
import { Txt } from "../components/Txt.tsx";
import { useStored, useUi } from "../context.ts";
import { palettes, radius, space } from "../theme.ts";

/** Le petit plan est dessiné sur un carré de ce côté. */
const SIDE = 168;
const ROADS: Point[][] = [
  [[55, 24], [73, 118]],
  [[11, 93], [150, 64]],
];
const TO_FILM: Point[] = [[16, 92], [62, 82]];
const DONE: Point[] = [[67, 81], [138, 66]];

/** La carte et une feuille, dans un thème donné : un dessin, pas la carte. */
function Preview({ theme }: { theme: Theme }) {
  const { colors } = useUi();
  const [width, setWidth] = useState(0);
  const shown = palettes[theme];
  const scale = width / SIDE;
  const sized = (lines: Point[][]) => lines.map((line) => line.map(([x, y]): Point => [x * scale, y * scale]));
  return (
    <View
      style={[styles.preview, { backgroundColor: shown.mapGround, borderColor: colors.border }]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      {width > 0 && (
        <>
          <Strokes lines={sized(ROADS)} color={shown.mapRoad} thickness={18 * scale} />
          <Strokes
            lines={sized([TO_FILM])}
            color={shown.accentLine}
            thickness={8 * scale}
            dash={[8 * scale, 12 * scale]}
          />
          <Strokes lines={sized([DONE])} color={shown.success} thickness={8 * scale} />
        </>
      )}
      <View style={[styles.sheet, { backgroundColor: shown.surfaceFloat }]} />
    </View>
  );
}

export function AppearanceScreen({ onClose }: { onClose: () => void }) {
  const { t, store } = useUi();
  const { prefs } = useStored();

  function choose(theme: Theme | null) {
    try {
      store.setPreferences({ theme });
    } catch {
      // Le téléphone n'a pas pu l'écrire : le choix d'avant reste coché.
    }
  }

  return (
    <Screen>
      <Header title={t.appearance} onBack={onClose} />
      <View style={styles.previews} importantForAccessibility="no-hide-descendants">
        <Preview theme="light" />
        <Preview theme="dark" />
      </View>
      <View accessibilityRole="radiogroup">
        <Choice
          title={t.likePhone}
          detail={t.themeHints.phone}
          isSelected={prefs.theme === null}
          onPress={() => choose(null)}
        />
        {(["light", "dark"] as const).map((theme) => (
          <Choice
            key={theme}
            title={t.themeNames[theme]}
            detail={t.themeHints[theme]}
            isSelected={prefs.theme === theme}
            onPress={() => choose(theme)}
          />
        ))}
      </View>
      <Txt variant="detail" tone="textDim">
        {t.themeNote}
      </Txt>
    </Screen>
  );
}

const styles = StyleSheet.create({
  previews: { flexDirection: "row", gap: space[3] },
  preview: { flex: 1, aspectRatio: 1, borderWidth: 1, borderRadius: radius.control, overflow: "hidden" },
  sheet: {
    position: "absolute",
    left: space[2],
    right: space[2],
    bottom: space[2],
    height: "24%",
    borderRadius: space[2],
  },
});
