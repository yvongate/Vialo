/** La flèche de retour et le titre d'un écran qui s'ouvre par-dessus les onglets. */
import { StyleSheet, View } from "react-native";

import { useUi } from "../context.ts";
import { space } from "../theme.ts";
import { IconButton } from "./IconButton.tsx";
import { Txt } from "./Txt.tsx";

export function Header({ title, onBack }: { title: string; onBack: () => void }) {
  const { t, colors } = useUi();
  return (
    <View style={styles.header}>
      <IconButton name="back" label={t.back} color={colors.text} onPress={onBack} />
      <Txt variant="subtitle" accessibilityRole="header" style={styles.title}>
        {title}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: space[2] },
  title: { flex: 1 },
});
