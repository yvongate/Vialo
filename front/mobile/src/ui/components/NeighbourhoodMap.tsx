/** Le plan dessiné de la première page de présentation : des rues à filmer, des rues faites, et
 * une rue choisie de A à B. Un dessin, pas la carte. */
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { Point } from "../../logic/geometry.ts";
import { useUi } from "../context.ts";
import { Strokes } from "./Strokes.tsx";
import { Txt } from "./Txt.tsx";

/** Le dessin est fait pour cette largeur, et s'agrandit avec l'écran. */
const WIDTH = 390;
const A: Point = [92, 274];
const B: Point = [213, 240];

/** Les rues, prolongées jusqu'aux bords. */
const ROADS: Point[][] = [
  [[0, 130], [43, 113], [118, 96], [181, 76], [390, 56]],
  [[18, 0], [43, 116], [92, 274], [123, 423], [146, 560]],
  [[174, 0], [181, 76], [196, 166], [213, 240], [243, 326], [258, 404], [290, 560]],
  [[0, 294], [92, 274], [213, 240], [390, 224]],
  [[0, 441], [123, 423], [258, 404], [390, 356]],
  [[336, 0], [348, 66], [378, 224], [390, 330]],
];
const TO_FILM: Point[][] = [
  [[43, 113], [118, 96], [181, 76], [385, 56]],
  [[174, 0], [181, 76]],
  [[348, 66], [378, 224]],
  [[92, 274], [123, 423], [138, 521]],
  [[123, 423], [258, 404], [390, 356]],
];
const DONE: Point[][] = [
  [[181, 76], [196, 166], [213, 240], [378, 224]],
  [[213, 240], [243, 326], [258, 404]],
];
const RESERVED: Point[][] = [[[43, 116], [92, 274]]];
const CHOSEN: Point[][] = [[A, B]];
/** Les maisons : gauche, haut, largeur, hauteur. */
const BUILDINGS = [
  [0, 10, 14, 80], [36, 14, 58, 40], [104, 8, 56, 48], [196, 14, 60, 30], [272, 8, 50, 34],
  [364, 10, 26, 30], [60, 130, 44, 34], [116, 122, 54, 26], [76, 180, 30, 44], [120, 164, 58, 46],
  [214, 108, 44, 40], [272, 100, 56, 30], [218, 164, 38, 42], [268, 146, 74, 50], [0, 168, 40, 52],
  [0, 236, 48, 36], [2, 312, 66, 46], [14, 376, 60, 34], [130, 290, 56, 40], [146, 348, 70, 36],
  [272, 264, 46, 44], [330, 252, 40, 60], [280, 326, 58, 38], [10, 462, 56, 60], [164, 440, 60, 34],
  [306, 420, 62, 46], [318, 484, 44, 52], [92, 24, 8, 30],
];

export function NeighbourhoodMap() {
  const { colors } = useUi();
  const [width, setWidth] = useState(0);
  const scale = width / WIDTH;
  const sized = (lines: Point[][]) => lines.map((line) => line.map(([x, y]): Point => [x * scale, y * scale]));
  const box = (x: number, y: number, w: number, h: number) =>
    ({ position: "absolute", left: x * scale, top: y * scale, width: w * scale, height: h * scale }) as const;

  return (
    <View
      style={[styles.map, { backgroundColor: colors.mapGround }]}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      importantForAccessibility="no-hide-descendants"
    >
      {width > 0 && (
        <>
          {BUILDINGS.map(([x, y, w, h]) => (
            <View key={`${x},${y}`} style={[box(x, y, w, h), styles.building, { backgroundColor: colors.mapBuilding }]} />
          ))}
          <View style={[box(154, 444, 96, 80), styles.pitch, { backgroundColor: colors.mapGreen, borderColor: colors.mapRoad }]} />
          <Strokes lines={sized(ROADS)} color={colors.mapRoad} thickness={22 * scale} />
          <Strokes lines={sized(RESERVED)} color={colors.reserved} thickness={5 * scale} />
          <View style={styles.faded}>
            <Strokes lines={sized(DONE)} color={colors.success} thickness={10 * scale} />
            <Strokes lines={sized(TO_FILM)} color={colors.accentLine} thickness={7 * scale} dash={[10 * scale, 14 * scale]} />
          </View>
          <Strokes lines={sized(CHOSEN)} color={colors.accentLine} thickness={10 * scale} dash={[20 * scale, 18 * scale]} />
          {[A, B].map(([x, y], i) => (
            <View key={i} style={[box(x, y, 0, 0), styles.anchor]}>
              <View style={[styles.end, { backgroundColor: colors.text, borderColor: colors.bg }]}>
                <Txt variant="action" style={{ color: colors.bg }}>
                  {i === 0 ? "A" : "B"}
                </Txt>
              </View>
            </View>
          ))}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  map: { ...StyleSheet.absoluteFill, overflow: "hidden" },
  building: { borderRadius: 3 },
  pitch: { borderWidth: 2 },
  faded: { ...StyleSheet.absoluteFill, opacity: 0.55 },
  anchor: { alignItems: "center", justifyContent: "center", overflow: "visible" },
  end: {
    position: "absolute",
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
