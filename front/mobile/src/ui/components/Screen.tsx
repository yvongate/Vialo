/** Un écran natif : marges, bords du téléphone, et l'action principale en bas, sous le pouce. */
import type { ReactNode } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from "react-native";

import { useUi } from "../context.ts";
import { space } from "../theme.ts";

export interface ScreenProps {
  children: ReactNode;
  footer?: ReactNode;
  /** Sous les onglets, le bas du téléphone est déjà pris. */
  hasTabs?: boolean;
}

export function Screen({ children, footer, hasTabs }: ScreenProps) {
  const { colors, insets } = useUi();
  const bottom = hasTabs ? 0 : insets.bottom;
  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.screen, { backgroundColor: colors.bg, paddingTop: insets.top }]}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
      {footer && <View style={[styles.footer, { paddingBottom: space[4] + bottom }]}>{footer}</View>}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flexGrow: 1, padding: space[5], paddingTop: space[6], gap: space[3] },
  footer: { paddingHorizontal: space[5], paddingTop: space[2], gap: space[2] },
});
