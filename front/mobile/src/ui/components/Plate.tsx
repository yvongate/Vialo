/** La plaque de rue : fond encre, filet blanc. Dans la caméra. */
import { StyleSheet, View } from "react-native";

import { palettes, radius, space } from "../theme.ts";
import { Txt } from "./Txt.tsx";

const { text: ink, bg: white } = palettes.light;

export function Plate({ name }: { name: string }) {
  return (
    <View style={styles.plate}>
      <View style={styles.rule}>
        <Txt variant="subtitle" numberOfLines={1} style={styles.name}>
          {name}
        </Txt>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  plate: { backgroundColor: ink, borderRadius: radius.plate, padding: space[1] / 2 + 1, flexShrink: 1 },
  rule: { borderWidth: 1, borderColor: white, borderRadius: radius.plate - 3, paddingHorizontal: space[3], paddingVertical: space[1] },
  name: { color: white, fontSize: 18, lineHeight: 22 },
});
