/** Une rue filmée dans « Mes missions » : sa vignette, son nom, son état en mots, et l'envoi. */
import { Pressable, StyleSheet, View } from "react-native";

import type { Tracked, TrackState } from "../../logic/tracking.ts";
import { useUi } from "../context.ts";
import { radius, size, space } from "../theme.ts";
import { useFocusRing } from "./focus.ts";
import { Icon } from "./Icon.tsx";
import { Trace, type TraceProps } from "./Trace.tsx";
import { Txt } from "./Txt.tsx";

/** La forme du trait dit l'état, avec ou sans la couleur. */
export const TRACE_OF: Record<TrackState, TraceProps["variant"]> = {
  waiting: "mine",
  sending: "mine",
  paused: "mine",
  lost: "mine",
  computing: "computing",
  interrupted: "computing",
  done: "done",
  rejected: "refused",
};

export interface MissionRowProps {
  mission: Tracked;
  /** L'état en mots. */
  status: string;
  onPress: () => void;
}

export function MissionRow({ mission, status, onPress }: MissionRowProps) {
  const { colors } = useUi();
  const { ring, ...focus } = useFocusRing();
  const { state, name, line, sentBytes, totalBytes } = mission;
  const percent = totalBytes > 0 ? Math.round((sentBytes * 100) / totalBytes) : 0;
  const hasBar = state === "sending" || state === "paused";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}. ${status}`}
      accessibilityValue={hasBar ? { min: 0, max: 100, now: percent } : undefined}
      onPress={onPress}
      {...focus}
      android_ripple={{ color: colors.border }}
      style={({ pressed }) => [
        styles.row,
        { borderBottomColor: colors.border },
        pressed && styles.pressed,
        ring,
      ]}
    >
      <View style={[styles.thumb, { backgroundColor: colors.surface }]}>
        <Trace
          line={line}
          height={40}
          variant={TRACE_OF[state]}
          hasEnds={false}
          background={colors.surface}
        />
      </View>
      <View style={styles.text}>
        <Txt variant="action">{name}</Txt>
        <Txt variant="detail" tone={state === "rejected" || state === "lost" ? "danger" : "textDim"}>
          {status}
        </Txt>
        {hasBar && (
          <View style={[styles.bar, { backgroundColor: colors.border }]}>
            <View style={[styles.fill, { width: `${percent}%`, backgroundColor: colors.success }]} />
          </View>
        )}
      </View>
      <Icon name="chevron" color={colors.textFaint} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[3],
    minHeight: size.button,
    paddingVertical: space[3],
    borderBottomWidth: 1,
  },
  pressed: { opacity: 0.7 },
  thumb: { width: 72, padding: space[2], borderRadius: radius.control },
  text: { flex: 1, gap: space[1] / 2 },
  bar: { height: 6, borderRadius: 3, overflow: "hidden", marginTop: space[1] },
  fill: { height: 6 },
});
