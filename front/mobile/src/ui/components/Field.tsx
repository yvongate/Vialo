/** Un champ : libellé au-dessus, aide ou erreur dessous. */
import { useState } from "react";
import { StyleSheet, TextInput, type TextInputProps, View } from "react-native";

import { useUi } from "../context.ts";
import { radius, size, space, type } from "../theme.ts";
import { IconButton } from "./IconButton.tsx";
import { Txt } from "./Txt.tsx";

export interface FieldProps extends TextInputProps {
  label: string;
  help?: string;
  error?: string | null;
  /** Un mot de passe : caché, avec l'œil pour le relire. */
  isSecret?: boolean;
}

export function Field({ label, help, error, isSecret, ...props }: FieldProps) {
  const { t, colors } = useUi();
  const [isShown, setShown] = useState(false);
  return (
    <View style={styles.field}>
      <Txt variant="detail" isStrong>
        {label}
      </Txt>
      <View>
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={colors.textFaint}
          {...props}
          secureTextEntry={isSecret && !isShown}
          style={[
            styles.input,
            type.action,
            { color: colors.text, borderColor: error ? colors.danger : colors.borderField },
            error ? styles.wrong : null,
            isSecret && styles.secret,
          ]}
        />
        {isSecret && (
          <IconButton
            name={isShown ? "eyeOff" : "eye"}
            label={isShown ? t.hidePassword : t.showPassword}
            color={colors.textDim}
            style={styles.eye}
            onPress={() => setShown(!isShown)}
          />
        )}
      </View>
      {error ? (
        <Txt variant="detail" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Txt>
      ) : (
        help && (
          <Txt variant="detail" tone="textFaint">
            {help}
          </Txt>
        )
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: space[2] },
  input: { minHeight: size.button, borderWidth: 1, borderRadius: radius.control, paddingHorizontal: space[4] },
  wrong: { borderWidth: 2 },
  secret: { paddingRight: size.touch + space[2] },
  eye: { position: "absolute", right: space[1], top: (size.button - size.touch) / 2 },
});
