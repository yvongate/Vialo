/** Le déclencheur : un rond pour partir, un carré pour s'arrêter, et ce qu'il fait écrit à côté. */
import { Pressable, StyleSheet, View } from "react-native";

import { palettes, size, space } from "../theme.ts";
import { useFocusRing } from "./focus.ts";
import { Txt } from "./Txt.tsx";

const colors = palettes.immersive;

export interface RecordButtonProps {
  label: string;
  isRecording: boolean;
  isDisabled?: boolean;
  onPress: () => void;
}

export function RecordButton({ label, isRecording, isDisabled, onPress }: RecordButtonProps) {
  const { ring, ...focus } = useFocusRing();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: isDisabled }}
      disabled={isDisabled}
      onPress={onPress}
      {...focus}
      style={({ pressed }) => [styles.row, pressed && styles.pressed, isDisabled && styles.disabled, ring]}
    >
      <View style={[styles.ring, { borderColor: colors.text }]}>
        <View style={[isRecording ? styles.square : styles.dot, { backgroundColor: colors.record }]} />
      </View>
      <Txt variant="action" style={{ color: colors.text }}>
        {label}
      </Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space[4] },
  ring: {
    width: size.record,
    height: size.record,
    borderRadius: size.record / 2,
    borderWidth: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  dot: { width: 60, height: 60, borderRadius: 30 },
  square: { width: 30, height: 30, borderRadius: space[2] },
  pressed: { transform: [{ scale: 0.98 }] },
  disabled: { opacity: 0.5 },
});
