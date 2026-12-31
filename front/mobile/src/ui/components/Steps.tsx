/** Les étapes d'une rue, de la réservation à la scène. Ce sont de vraies étapes, dans l'ordre. */
import { StyleSheet, View } from "react-native";

import { useUi } from "../context.ts";
import { space } from "../theme.ts";
import { Icon } from "./Icon.tsx";
import { Txt } from "./Txt.tsx";

export interface Step {
  label: string;
  state: "done" | "current" | "todo" | "paused";
}

export function Steps({ steps }: { steps: Step[] }) {
  const { t, colors } = useUi();
  return (
    <View>
      {steps.map(({ label, state }, i) => (
        <View
          key={label}
          style={styles.step}
          accessible
          accessibilityLabel={`${label}, ${t.stepStates[state]}`}
        >
          <View style={styles.rail}>
            <View
              style={[
                styles.dot,
                {
                  borderColor: { done: colors.success, current: colors.text, todo: colors.borderField, paused: colors.text }[state],
                  backgroundColor: { done: colors.success, current: colors.bg, todo: colors.bg, paused: colors.text }[state],
                },
              ]}
            >
              {state === "done" && (
                <View style={styles.check}>
                  <Icon name="check" color={colors.bg} />
                </View>
              )}
              {state === "paused" && (
                <View style={styles.pause}>
                  <View style={[styles.bar, { backgroundColor: colors.bg }]} />
                  <View style={[styles.bar, { backgroundColor: colors.bg }]} />
                </View>
              )}
            </View>
            {i < steps.length - 1 && (
              <View
                style={[styles.link, { backgroundColor: state === "done" ? colors.success : colors.border }]}
              />
            )}
          </View>
          <Txt
            variant="detail"
            tone={state === "todo" ? "textFaint" : "text"}
            isStrong={state === "current" || state === "paused"}
          >
            {label}
          </Txt>
        </View>
      ))}
    </View>
  );
}

const DOT = 24;

const styles = StyleSheet.create({
  step: { flexDirection: "row", gap: space[3], minHeight: 40 },
  rail: { width: DOT, alignItems: "center" },
  dot: {
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  // L'icône est dessinée sur 24 : elle est réduite pour tenir dans le rond.
  check: { transform: [{ scale: 0.75 }] },
  pause: { flexDirection: "row", gap: 3 },
  bar: { width: 3, height: 10, borderRadius: 1 },
  link: { flex: 1, width: 4 },
});
