/** Rien à montrer : un dessin, un titre, une phrase et quoi faire. */
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { space } from "../theme.ts";
import { Txt } from "./Txt.tsx";

export interface EmptyStateProps {
  art?: ReactNode;
  title: string;
  body: string;
  children?: ReactNode;
}

export function EmptyState({ art, title, body, children }: EmptyStateProps) {
  return (
    <View style={styles.state}>
      {art}
      <Txt variant="title" accessibilityRole="header">
        {title}
      </Txt>
      <Txt variant="detail" tone="textDim">
        {body}
      </Txt>
      <View style={styles.actions}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  state: { flex: 1, justifyContent: "center", gap: space[3] },
  actions: { gap: space[2], marginTop: space[2] },
});
