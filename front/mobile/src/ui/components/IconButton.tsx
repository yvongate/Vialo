/** Une icône seule qui se touche, avec son nom pour le lecteur d'écran. */
import { Pressable, StyleSheet, type ViewStyle } from "react-native";

import { radius, size } from "../theme.ts";
import { useFocusRing } from "./focus.ts";
import { Icon, type IconName } from "./Icon.tsx";

export interface IconButtonProps {
  name: IconName;
  label: string;
  color: string;
  background?: string;
  style?: ViewStyle;
  onPress: () => void;
}

export function IconButton({ name, label, color, background, style, onPress }: IconButtonProps) {
  const { ring, ...focus } = useFocusRing();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      {...focus}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: background },
        pressed && styles.pressed,
        style,
        ring,
      ]}
    >
      <Icon name={name} color={color} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: size.touch,
    height: size.touch,
    borderRadius: radius.control,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.7 },
});
