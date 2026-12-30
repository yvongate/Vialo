/** L'anneau du tour sur soi, couché sur la rue : il se remplit à mesure que l'on tourne. */
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { type Point, splitLine } from "../../logic/geometry.ts";
import { palettes, space } from "../theme.ts";
import { Strokes } from "./Strokes.tsx";

const colors = palettes.immersive;
const HEIGHT = 136;
const THICK = 8;
const STEPS = 48;

/** Une ellipse qui part du côté du marcheur, en bas. */
const ellipse = (width: number): Point[] =>
  Array.from({ length: STEPS + 1 }, (_, i) => {
    const angle = Math.PI / 2 + (i / STEPS) * 2 * Math.PI;
    return [
      width / 2 + Math.cos(angle) * (width / 2 - THICK),
      HEIGHT / 2 + Math.sin(angle) * (HEIGHT / 2 - THICK),
    ];
  });

export function TurnRing({ degrees }: { degrees: number }) {
  const [width, setWidth] = useState(0);
  const ring = width ? ellipse(width) : [];
  const [done] = splitLine(ring, degrees / 360);
  return (
    <View
      style={styles.ring}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      importantForAccessibility="no-hide-descendants"
    >
      <Strokes lines={[ring]} color={colors.bg} thickness={THICK + 6} />
      <Strokes lines={[ring]} color={colors.text} thickness={THICK} />
      <Strokes lines={[done]} color={colors.accent} thickness={THICK} />
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { height: HEIGHT, marginHorizontal: space[6], marginBottom: space[4] },
});
