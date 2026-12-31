/** Le bouton de DESIGN.md : 56 de haut, une seule action pleine par écran. */
import { ActivityIndicator, Pressable, StyleSheet } from "react-native";

import { useUi } from "../context.ts";
import { type Colors, palettes, radius, size, space } from "../theme.ts";
import { useFocusRing } from "./focus.ts";
import { Icon, type IconName } from "./Icon.tsx";
import { Txt } from "./Txt.tsx";

export interface ButtonProps {
  label: string;
  /** `film` orange, `visit` vert, `primary` encre, `second` contour ; `ghost`, `danger` et `link`
   * (souligné) sans fond ; `float` : petit, posé sur une image. */
  variant?: "film" | "visit" | "primary" | "second" | "ghost" | "danger" | "link" | "float";
  icon?: IconName;
  isLoading?: boolean;
  isDisabled?: boolean;
  /** Couleurs imposées : la caméra est sombre dans les deux thèmes. */
  colors?: Colors;
  onPress: () => void;
}

export function Button({ label, variant = "primary", icon, isLoading, isDisabled, onPress, ...props }: ButtonProps) {
  const ui = useUi();
  const colors = props.colors ?? ui.colors;
  const { ring, ...focus } = useFocusRing();
  const [fill, ink, edge] = {
    film: [colors.accent, colors.accentText, colors.accent],
    visit: [colors.successFill, palettes.light.bg, colors.successFill],
    primary: [colors.primary, colors.primaryText, colors.primary],
    second: ["transparent", colors.text, colors.border],
    ghost: ["transparent", colors.text, "transparent"],
    danger: ["transparent", colors.danger, "transparent"],
    link: ["transparent", colors.text, "transparent"],
    float: [colors.surfaceFloat, colors.text, colors.surfaceFloat],
  }[variant];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled || isLoading, busy: isLoading }}
      disabled={isDisabled || isLoading}
      onPress={onPress}
      {...focus}
      android_ripple={{ color: colors.border }}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: fill, borderColor: edge },
        variant === "float" && styles.float,
        pressed && styles.pressed,
        isDisabled && styles.disabled,
        ring,
      ]}
    >
      {isLoading ? <ActivityIndicator color={ink} /> : icon && <Icon name={icon} color={ink} />}
      <Txt variant="action" style={[{ color: ink }, variant === "link" && styles.link]}>
        {label}
      </Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: size.button,
    paddingHorizontal: space[4],
    borderRadius: radius.control,
    borderWidth: 1,
    overflow: "hidden",
    flexDirection: "row",
    gap: space[2],
    alignItems: "center",
    justifyContent: "center",
  },
  float: { minHeight: size.touch, boxShadow: "0 2px 14px rgba(19, 35, 28, 0.14)" },
  pressed: { transform: [{ scale: 0.98 }] },
  disabled: { opacity: 0.5 },
  link: { textDecorationLine: "underline" },
});
