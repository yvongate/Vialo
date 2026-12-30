/** Une confirmation : la carte ou la liste se voile, l'action qui garde est la pleine. */
import { Modal, StyleSheet, View } from "react-native";

import { useUi } from "../context.ts";
import { radius, space } from "../theme.ts";
import { Button } from "./Button.tsx";
import { Txt } from "./Txt.tsx";

export interface DialogProps {
  title: string;
  body: string;
  keepLabel: string;
  confirmLabel: string;
  onKeep: () => void;
  onConfirm: () => void;
}

export function Dialog({ title, body, keepLabel, confirmLabel, onKeep, onConfirm }: DialogProps) {
  const { colors } = useUi();
  return (
    <Modal transparent statusBarTranslucent navigationBarTranslucent onRequestClose={onKeep}>
      <View style={[styles.scrim, { backgroundColor: colors.scrim }]}>
        <View style={[styles.dialog, { backgroundColor: colors.surfaceFloat }]}>
          <Txt variant="subtitle" accessibilityRole="header">
            {title}
          </Txt>
          <Txt variant="detail" tone="textDim">
            {body}
          </Txt>
          <Button label={keepLabel} onPress={onKeep} />
          <Button label={confirmLabel} variant="danger" onPress={onConfirm} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: "center", padding: space[6] },
  dialog: { borderRadius: radius.sheet, padding: space[6], gap: space[3] },
});
