/** Les quatre gestes, chacun dessiné dans un carré de 64. */
import { StyleSheet, View } from "react-native";

import type { Point } from "../../logic/geometry.ts";
import { useUi } from "../context.ts";
import { type Colors, radius } from "../theme.ts";
import { Strokes } from "./Strokes.tsx";

const round = (x: number, y: number, r: number, from = 0, to = 360): Point[] =>
  Array.from({ length: 17 }, (_, i) => {
    const angle = ((from + ((to - from) * i) / 16) * Math.PI) / 180;
    return [x + r * Math.cos(angle), y + r * Math.sin(angle)];
  });

type Part = [keyof Colors, Point[][], number];

/** Dans l'ordre des textes : le téléphone, le pas, les deux côtés, les passants. */
const GESTURES: Part[][] = [
  [
    [
      "text",
      [
        [[28, 16], [36, 16], [40, 20], [40, 44], [36, 48], [28, 48], [24, 44], [24, 20], [28, 16]],
        [[30, 42], [34, 42]],
      ],
      3,
    ],
    ["success", [[[12, 32], [17, 32]], [[47, 32], [52, 32]]], 4],
  ],
  [
    ["accentLine", [[[13, 34], [13.1, 34]], [[23, 34], [23.1, 34]], [[33, 34], [33.1, 34]]], 6],
    ["accentLine", [[[43, 26], [52, 34], [43, 42]]], 4],
    ["borderField", [[[12, 49], [52, 49]]], 2],
  ],
  [
    ["borderField", [[[14, 13], [14, 51]], [[50, 13], [50, 51]]], 3],
    ["success", [[[26, 50], [26, 15]], [[20, 22], [26, 15], [32, 22]]], 3],
    ["accentLine", [[[39, 14], [39, 49]], [[33, 42], [39, 49], [45, 42]]], 3],
  ],
  [
    ["text", [round(24, 21, 7), round(24, 49, 13, 180, 360)], 3],
    ["success", [[[40, 36], [53, 36]], [[47, 30], [53, 36], [47, 42]]], 3],
  ],
];

export function GestureArt({ gesture }: { gesture: number }) {
  const { colors } = useUi();
  return (
    <View style={[styles.art, { backgroundColor: colors.surface }]} importantForAccessibility="no-hide-descendants">
      {GESTURES[gesture].map(([color, lines, thickness], i) => (
        <Strokes key={i} lines={lines} color={colors[color]} thickness={thickness} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  art: { width: 64, height: 64, borderRadius: radius.control },
});
