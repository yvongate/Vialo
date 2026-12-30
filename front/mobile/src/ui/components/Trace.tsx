/** Le trait d'une rue, de A à B (DESIGN.md) : sa forme dit son état, avec ou sans la couleur. */
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { fitLine, type Point } from "../../logic/geometry.ts";
import type { Line } from "../../logic/types.ts";
import { useUi } from "../context.ts";
import { type Colors, palettes } from "../theme.ts";
import { Strokes } from "./Strokes.tsx";
import { Txt } from "./Txt.tsx";

const END = 24;

/** Une rue qui n'est nulle part, pour les écrans vides. */
const ANY_STREET: Line = [
  [0, 0],
  [0.2, 0.05],
  [0.4, 0.16],
  [0.6, 0.11],
  [0.8, 0.07],
  [1, 0.24],
];

export interface TraceProps {
  line: Line;
  height: number;
  /** `mine` : réservée par vous ; `filmed` : gardée dans le téléphone ; `rail` : à parcourir. */
  variant: "mine" | "filmed" | "rail";
  /** Les bouts A et B ; une petite vignette n'en a pas. */
  hasEnds?: boolean;
  /** Couleurs imposées : la caméra est sombre dans les deux thèmes. */
  colors?: Colors;
}

/** Le pointillé orange d'une rue à filmer, sans rue précise. */
export function ToFilmTrace() {
  const { colors } = useUi();
  const [width, setWidth] = useState(0);
  return (
    <View style={{ height: 96, alignSelf: "stretch" }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 && (
        <Strokes lines={[fitLine(ANY_STREET, width, 96, 8)]} color={colors.accentLine} thickness={8} dash={[14, 18]} />
      )}
    </View>
  );
}

export function Trace({ line, height, variant, hasEnds = true, colors: imposed }: TraceProps) {
  const ui = useUi();
  const colors = imposed ?? ui.colors;
  const [width, setWidth] = useState(0);
  const points: Point[] = width ? fitLine(line, width, height, hasEnds ? END : 8) : [];
  const thick = hasEnds ? 8 : 4;
  const ink = ui.scheme === "dark" ? palettes.dark.text : palettes.light.text;

  return (
    <View style={{ height, alignSelf: "stretch" }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {variant === "mine" && <Strokes lines={[points]} color={ink} thickness={thick + (hasEnds ? 6 : 3)} />}
      <Strokes
        lines={[points]}
        color={variant === "mine" ? colors.accent : variant === "filmed" ? colors.success : colors.border}
        thickness={thick}
      />
      {hasEnds && points.length > 1 && (
        <>
          <End label="A" at={points[0]} colors={colors} />
          <End label="B" at={points[points.length - 1]} colors={colors} />
        </>
      )}
    </View>
  );
}

function End({ label, at: [x, y], colors }: { label: string; at: Point; colors: Colors }) {
  return (
    <View
      style={[
        styles.end,
        { left: x - END / 2, top: y - END / 2, backgroundColor: colors.text, borderColor: colors.bg },
      ]}
    >
      <Txt variant="tab" isStrong style={{ color: colors.bg }}>
        {label}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  end: {
    position: "absolute",
    width: END,
    height: END,
    borderRadius: END / 2,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
