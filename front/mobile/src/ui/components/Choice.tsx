/** Le choix unique de DESIGN.md : une ligne par choix, un rond à droite, un anneau vert épais
 * pour celui qui est pris. */
import { Pressable, StyleSheet, View } from "react-native";

import { useUi } from "../context.ts";
import { size, space } from "../theme.ts";
import { useFocusRing } from "./focus.ts";
import { Txt } from "./Txt.tsx";

const RING = 26;

export interface ChoiceProps {
  title: string;
  detail?: string;
  isSelected: boolean;
  onPress: () => void;
}

export function Choice({ title, detail, isSelected, onPress }: ChoiceProps) {
  const { colors } = useUi();
  const { ring, ...focus } = useFocusRing();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: isSelected }}
      onPress={onPress}
      {...focus}
      android_ripple={{ color: colors.border }}
      style={[styles.row, { borderBottomColor: colors.border }, ring]}
    >
      <View style={styles.text}>
        <Txt isStrong>{title}</Txt>
        {detail !== undefined && (
          <Txt variant="detail" tone="textDim">
            {detail}
          </Txt>
        )}
      </View>
      <View
        style={[
          styles.ring,
          isSelected
            ? { borderWidth: space[2], borderColor: colors.success }
            : { borderWidth: 2, borderColor: colors.borderField },
        ]}
      />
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
  text: { flex: 1 },
  ring: { width: RING, height: RING, borderRadius: RING / 2 },
});
