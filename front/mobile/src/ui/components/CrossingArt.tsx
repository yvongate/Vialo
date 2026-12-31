/** Entre les deux sens : l'aller fait, de A à B, puis traverser et revenir par l'autre côté. */
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { Point } from "../../logic/geometry.ts";
import type { Line } from "../../logic/types.ts";
import { useUi } from "../context.ts";
import { radius, space } from "../theme.ts";
import { Strokes } from "./Strokes.tsx";
import { Trace } from "./Trace.tsx";

/** Une rue droite, A à gauche. */
const STRAIGHT: Line = [
  [0, 0],
  [1, 0],
];
const HEIGHT = 40;
const Y = 24;

export function CrossingArt() {
  const { colors } = useUi();
  const [width, setWidth] = useState(0);
  const back: Point[] = [[width - 40, Y], [32, Y]];
  const head: Point[] = [[44, Y - 10], [32, Y], [44, Y + 10]];
  const turn: Point[] = [[width - 18, 2], [width - 10, 12], [width - 12, Y - 2], [width - 24, Y]];
  return (
    <View
      style={[styles.art, { backgroundColor: colors.surface }]}
      importantForAccessibility="no-hide-descendants"
    >
      <Trace line={STRAIGHT} height={32} variant="done" colors={{ ...colors, bg: colors.surface }} />
      <View style={{ height: HEIGHT }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
        {width > 0 && (
          <>
            <Strokes lines={[turn]} color={colors.text} thickness={2} />
            <Strokes lines={[back]} color={colors.accentLine} thickness={6} dash={[12, 14]} />
            <Strokes lines={[head]} color={colors.accentLine} thickness={6} />
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  art: { borderRadius: radius.card, padding: space[3] },
});
