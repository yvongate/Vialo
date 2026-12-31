/** Une ligne qui ouvre un écran : icône, titre, détail et chevron. Toute la ligne se touche. */
import { Pressable, StyleSheet, View } from "react-native";

import { useUi } from "../context.ts";
import { size, space } from "../theme.ts";
import { useFocusRing } from "./focus.ts";
import { Icon, type IconName } from "./Icon.tsx";
import { Txt } from "./Txt.tsx";

export interface RowProps {
  icon: IconName;
  title: string;
  detail?: string;
  onPress: () => void;
}

export function Row({ icon, title, detail, onPress }: RowProps) {
  const { colors } = useUi();
  const { ring, ...focus } = useFocusRing();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      {...focus}
      android_ripple={{ color: colors.border }}
      style={[styles.row, { borderBottomColor: colors.border }, ring]}
    >
      <Icon name={icon} color={colors.textDim} />
      <View style={styles.text}>
        <Txt isStrong>{title}</Txt>
        {detail !== undefined && (
          <Txt variant="detail" tone="textDim">
            {detail}
          </Txt>
        )}
      </View>
      <Icon name="chevron" color={colors.textDim} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[3],
    minHeight: size.button,
    paddingVertical: space[2],
    borderBottomWidth: 1,
  },
  text: { flex: 1 },
});
