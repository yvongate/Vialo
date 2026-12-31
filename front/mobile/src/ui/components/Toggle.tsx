/** L'interrupteur de DESIGN.md : 54 sur 32, vert et bille à droite quand il est activé. Toute la
 * ligne se touche. */
import { Pressable, StyleSheet, View } from "react-native";

import { useUi } from "../context.ts";
import { palettes, size, space } from "../theme.ts";
import { useFocusRing } from "./focus.ts";
import { Txt } from "./Txt.tsx";

const WIDTH = 54;
const HEIGHT = 32;
const KNOB = 22;

export interface ToggleProps {
  title: string;
  detail: string;
  isOn: boolean;
  onChange: (isOn: boolean) => void;
}

export function Toggle({ title, detail, isOn, onChange }: ToggleProps) {
  const { colors } = useUi();
  const { ring, ...focus } = useFocusRing();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: isOn }}
      onPress={() => onChange(!isOn)}
      {...focus}
      android_ripple={{ color: colors.border }}
      style={[styles.row, { borderBottomColor: colors.border }, ring]}
    >
      <View style={styles.text}>
        <Txt isStrong>{title}</Txt>
        <Txt variant="detail" tone="textDim">
          {detail}
        </Txt>
      </View>
      <View
        style={[
          styles.track,
          isOn
            ? { backgroundColor: colors.successFill, borderColor: colors.successFill, alignItems: "flex-end" }
            : { borderColor: colors.borderField, alignItems: "flex-start" },
        ]}
      >
        <View style={[styles.knob, { backgroundColor: isOn ? palettes.light.bg : colors.textFaint }]} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[4],
    minHeight: size.button,
    paddingVertical: space[4],
    borderBottomWidth: 1,
  },
  text: { flex: 1 },
  track: {
    width: WIDTH,
    height: HEIGHT,
    borderRadius: HEIGHT / 2,
    borderWidth: 2,
    paddingHorizontal: (HEIGHT - KNOB) / 2 - 2,
    justifyContent: "center",
  },
  knob: { width: KNOB, height: KNOB, borderRadius: KNOB / 2 },
});
