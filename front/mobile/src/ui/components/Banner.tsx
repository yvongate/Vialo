/** Une ligne d'état en haut d'un écran : le serveur est là ou non. */
import { StyleSheet, View } from "react-native";

import { useUi } from "../context.ts";
import { radius, space } from "../theme.ts";
import { Icon, type IconName } from "./Icon.tsx";
import { Txt } from "./Txt.tsx";

export interface BannerProps {
  icon: IconName;
  /** Une première ligne en gras, au-dessus du texte. */
  title?: string;
  text: string;
  tone?: "neutral" | "success" | "danger";
}

export function Banner({ icon, title, text, tone = "neutral" }: BannerProps) {
  const { colors } = useUi();
  const [fill, ink] = {
    neutral: [colors.surface, colors.text],
    success: [colors.successSoft, colors.successText],
    danger: [colors.dangerSoft, colors.danger],
  }[tone];
  return (
    <View style={[styles.banner, { backgroundColor: fill }]} accessibilityLiveRegion="polite">
      <Icon name={icon} color={ink} />
      <View style={styles.text}>
        {title && (
          <Txt variant="detail" isStrong style={{ color: ink }}>
            {title}
          </Txt>
        )}
        <Txt variant="detail" style={{ color: ink }}>
          {text}
        </Txt>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[3],
    padding: space[3],
    borderRadius: radius.control,
  },
  text: { flex: 1 },
});
