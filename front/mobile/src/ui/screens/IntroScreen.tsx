/** La présentation du premier lancement : trois pages, que l'on peut passer (E08-REQ-02). */
import { type ReactNode, useEffect, useState } from "react";
import { Image, ScrollView, StatusBar, StyleSheet, View } from "react-native";

import { type Point, splitLine } from "../../logic/geometry.ts";
import type { Line } from "../../logic/types.ts";
import { Button } from "../components/Button.tsx";
import { LightStatusBar } from "../components/LightStatusBar.tsx";
import { NeighbourhoodMap } from "../components/NeighbourhoodMap.tsx";
import { Plate } from "../components/Plate.tsx";
import { Strokes } from "../components/Strokes.tsx";
import { Trace } from "../components/Trace.tsx";
import { Txt } from "../components/Txt.tsx";
import { useUi } from "../context.ts";
import { palettes, radius, space } from "../theme.ts";

const dark = palettes.immersive;

/** Une rue et un nom inventés, pour les images. */
const STREET: Line = Array.from({ length: 25 }, (_, i) => {
  const x = i / 24;
  return [x, 0.16 * x * x * (3 - 2 * x) + 0.035 * Math.sin(2.2 * Math.PI * x)];
});
const STREET_NAME = "Rue des Flamboyants";

const WAVE: Point[] = Array.from({ length: 25 }, (_, i) => [
  4 + (i * 104) / 24,
  9 - i / 12 + 2.5 * Math.cos((i * Math.PI) / 7),
]);

/** L'avancée : le trait, au tiers, aux deux tiers, puis entier et vert. */
function Progress({ page }: { page: number }) {
  const { t, colors } = useUi();
  const [part] = splitLine(WAVE, (page + 1) / 3);
  return (
    <View style={styles.progress} accessible accessibilityLabel={t.intro.page(page + 1)}>
      <Strokes lines={[WAVE]} color={colors.border} thickness={7} />
      <Strokes lines={[part]} color={page === 2 ? colors.success : colors.accent} thickness={7} />
    </View>
  );
}

/** La rue dessinée des deux dernières pages, et ce qui se pose dessus. */
function Street({ children }: { children: ReactNode }) {
  return (
    <>
      <Image source={require("../../../assets/rue.png")} style={styles.photo} resizeMode="cover" />
      {children}
    </>
  );
}

/** La flèche au sol : un chevron blanc au bord sombre. */
function GroundArrow() {
  const chevron: Point[][] = [[[12, 56], [70, 18], [128, 56]]];
  return (
    <View style={styles.arrow}>
      <Strokes lines={chevron} color={dark.bg} thickness={24} />
      <Strokes lines={chevron} color={dark.text} thickness={18} />
    </View>
  );
}

export function IntroScreen({ onDone }: { onDone: () => void }) {
  const { t, colors, insets, onBack } = useUi();
  const [page, setPage] = useState(0);
  const { title, body } = t.intro.pages[page];

  // Le retour d'Android revient à la page d'avant.
  useEffect(
    () =>
      onBack(() => {
        if (page > 0) setPage(page - 1);
        return page > 0;
      }),
    [page, onBack],
  );

  const art = [
    <NeighbourhoodMap key="map" />,
    <Street key="film">
      <View style={styles.panel}>
        <Trace line={STREET} height={88} variant="rail" progress={0.5} progressColor="accent" colors={dark} />
      </View>
    </Street>,
    <Street key="visit">
      <View style={[styles.plate, { top: insets.top + space[3] }]}>
        <Plate name={STREET_NAME} />
      </View>
      <GroundArrow />
    </Street>,
  ];

  return (
    <View style={[styles.fill, { backgroundColor: colors.bg }]}>
      {/* Le ciel dessiné est clair dans les deux thèmes. */}
      {page === 0 ? <LightStatusBar /> : <StatusBar barStyle="dark-content" />}
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.art} importantForAccessibility="no-hide-descendants">
          {art[page]}
        </View>
        <View style={[styles.sheet, { backgroundColor: colors.bg, paddingBottom: insets.bottom + space[5] }]}>
          <Progress page={page} />
          <Txt variant="title" textBreakStrategy="balanced" accessibilityRole="header" accessibilityLiveRegion="polite">
            {title}
          </Txt>
          <Txt variant="detail" tone="textDim" style={styles.body}>
            {body}
          </Txt>
          <Button
            label={page === 2 ? t.intro.start : t.intro.next}
            variant={page === 2 ? "visit" : "primary"}
            onPress={page === 2 ? onDone : () => setPage(page + 1)}
          />
        </View>
      </ScrollView>
      <View style={[styles.skip, { top: insets.top + space[3] }]}>
        <Button label={t.intro.skip} variant="float" onPress={onDone} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1 },
  art: { flex: 1, minHeight: 280, overflow: "hidden" },
  photo: { position: "absolute", top: 0, left: 0, width: "100%", height: "100%" },
  panel: {
    position: "absolute",
    left: space[5],
    right: space[5],
    bottom: space[8] * 2,
    padding: space[3],
    borderRadius: radius.card,
    backgroundColor: dark.bg,
  },
  plate: { position: "absolute", left: space[4], right: 120, flexDirection: "row" },
  arrow: { position: "absolute", bottom: space[8] * 2, alignSelf: "center", width: 140, height: 72 },
  sheet: {
    marginTop: -radius.sheet,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    padding: space[5],
    paddingTop: space[6],
    gap: space[3],
  },
  progress: { width: 112, height: 16 },
  // Les trois pages gardent leur bouton à la même hauteur.
  body: { minHeight: 63 },
  skip: { position: "absolute", right: space[4] },
});
