/** Un texte aux styles de DESIGN.md. Chiffres à largeur fixe. */
import { Text, type TextProps } from "react-native";

import { useUi } from "../context.ts";
import { type Colors, fonts, type } from "../theme.ts";

export interface TxtProps extends TextProps {
  variant?: keyof typeof type;
  tone?: keyof Colors;
  /** Barlow 600, pour mettre un mot en avant sans changer de taille. */
  isStrong?: boolean;
}

export function Txt({ variant = "body", tone = "text", isStrong, style, ...props }: TxtProps) {
  const { colors } = useUi();
  return (
    <Text
      {...props}
      style={[
        type[variant],
        { color: colors[tone], fontVariant: ["tabular-nums"] },
        isStrong && { fontFamily: fonts.semibold },
        style,
      ]}
    />
  );
}
