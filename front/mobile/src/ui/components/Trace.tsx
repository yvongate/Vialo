/** Le trait d'une rue, de A à B (DESIGN.md) : sa forme dit son état, avec ou sans la couleur. */
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { fitLine, type Point, splitLine } from "../../logic/geometry.ts";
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
  /** `mine` : réservée par vous ; `filmed` : gardée dans le téléphone ; `rail` : à parcourir ;
   * `computing` : en calcul, creux ; `done` : faite ; `refused` : à refilmer. */
  variant: "mine" | "filmed" | "rail" | "computing" | "done" | "refused";
  /** Sur un rail, la part envoyée ou marchée, de 0 à 1. */
  progress?: number;
  /** La couleur de cette part : verte pour l'envoi, orange pour la marche. */
  progressColor?: "success" | "accent";
  /** La part se compte depuis B : la marche du retour. */
  isFromEnd?: boolean;
  /** L'envoi est coupé : une brèche marque l'endroit de la reprise. */
  isCut?: boolean;
  /** Le fond sous le trait, pour le creux et la brèche. */
  background?: string;
  /** Deux voies : la rue filmée des deux côtés. */
  isDouble?: boolean;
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

export function Trace(props: TraceProps) {
  const { line, height, variant, progress, isCut, isDouble, hasEnds = true, colors: imposed } = props;
  const { progressColor = "success", isFromEnd } = props;
  const ui = useUi();
  const colors = imposed ?? ui.colors;
  const [width, setWidth] = useState(0);
  const points: Point[] = width ? fitLine(line, width, height, hasEnds ? END : 8) : [];
  const thick = hasEnds ? 8 : 4;
  const under = props.background ?? colors.bg;
  const [sent, rest] =
    progress === undefined
      ? [[], []]
      : splitLine(isFromEnd ? [...points].reverse() : points, progress, isCut ? 8 : 0);
  const color = {
    mine: colors.accent,
    filmed: colors.success,
    rail: colors.border,
    computing: colors.success,
    done: colors.success,
    refused: colors.accentLine,
  }[variant];
  const ink = ui.scheme === "dark" ? palettes.dark.text : palettes.light.text;
  const lanes = isDouble ? [-7, 7].map((shift) => points.map(([x, y]): Point => [x, y + shift])) : [points];

  return (
    <View style={{ height, alignSelf: "stretch" }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {variant === "mine" && <Strokes lines={lanes} color={ink} thickness={thick + (hasEnds ? 6 : 3)} />}
      <Strokes
        lines={lanes}
        color={color}
        thickness={variant === "computing" ? thick + 2 : thick}
        dash={variant === "refused" ? [thick, thick + 4] : undefined}
      />
      {variant === "computing" && <Strokes lines={[points]} color={under} thickness={thick - 2} />}
      {sent.length > 1 && (
        <>
          {isCut && <Strokes lines={[points]} color={under} thickness={thick + 2} />}
          {isCut && <Strokes lines={[rest]} color={colors.border} thickness={thick} />}
          <Strokes lines={[sent]} color={colors[progressColor]} thickness={thick} />
        </>
      )}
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
