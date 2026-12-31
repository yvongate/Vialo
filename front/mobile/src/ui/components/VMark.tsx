/** Le V de Vialo, comme sur l'icône : une branche orange en pointillé, une branche verte pleine,
 * sur fond nuit. La même géométrie que `assets/make-images.mjs`. */
import { View } from "react-native";

import type { Point } from "../../logic/geometry.ts";
import { palettes } from "../theme.ts";
import { Strokes } from "./Strokes.tsx";

const ORANGE: Point[][] = [
  [[11.5, 11.5], [25.5, 37.5]],
  [[35.5, 61.5], [47.5, 83.5]],
];
const GREEN: Point[][] = [[[54.5, 88.5], [96.5, 11.5]]];
/** La boîte du dessin : 108 sur 100. */
const WIDTH = 108;
const THICKNESS = 23;

export function VMark({ width }: { width: number }) {
  const scale = width / WIDTH;
  const sized = (lines: Point[][]) => lines.map((line) => line.map(([x, y]): Point => [x * scale, y * scale]));
  return (
    <View style={{ width, height: 100 * scale }} importantForAccessibility="no-hide-descendants">
      <Strokes lines={sized(ORANGE)} color={palettes.immersive.accent} thickness={THICKNESS * scale} />
      <Strokes lines={sized(GREEN)} color={palettes.immersive.success} thickness={THICKNESS * scale} />
    </View>
  );
}
