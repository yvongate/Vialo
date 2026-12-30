/** Un champ : libellé au-dessus, aide ou erreur dessous. */
import { StyleSheet, TextInput, type TextInputProps, View } from "react-native";

import { useUi } from "../context.ts";
import { radius, size, space, type } from "../theme.ts";
import { Txt } from "./Txt.tsx";

export interface FieldProps extends TextInputProps {
  label: string;
  help?: string;
  error?: string | null;
}

export function Field({ label, help, error, ...props }: FieldProps) {
  const { colors } = useUi();
  return (
    <View style={styles.field}>
      <Txt variant="detail" isStrong>
        {label}
      </Txt>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.textFaint}
        {...props}
        style={[
          styles.input,
          type.action,
          { color: colors.text, borderColor: error ? colors.danger : colors.borderField },
          error ? styles.wrong : null,
        ]}
      />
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
});
