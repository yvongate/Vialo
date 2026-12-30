/** Des lignes à bouts ronds, faites de vues : aucune bibliothèque de dessin. */
import { View } from "react-native";

import { dashes, type Point, segments } from "../../logic/geometry.ts";

export interface StrokesProps {
  lines: Point[][];
  color: string;
  thickness: number;
  /** Longueurs du tiret et du vide. */
  dash?: [number, number];
}

export function Strokes({ lines, color, thickness, dash }: StrokesProps) {
  const pieces = dash ? lines.flatMap((line) => dashes(line, ...dash)) : lines;
  return pieces
    .flatMap((line) => segments(line, thickness))
    .map(({ angle, ...box }, i) => (
      <View
        key={i}
        style={{
          position: "absolute",
          ...box,
          borderRadius: thickness / 2,
          backgroundColor: color,
          transform: [{ rotate: `${angle}deg` }],
        }}
      />
    ));
}
