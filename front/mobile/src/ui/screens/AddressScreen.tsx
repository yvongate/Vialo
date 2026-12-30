/** L'adresse du serveur : saisie une fois, gardée, puis vérifiée (E02-REQ-01 et 02). */
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { hostOf, normalizeAddress } from "../../logic/address.ts";
import { Button } from "../components/Button.tsx";
import { Field } from "../components/Field.tsx";
import { IconButton } from "../components/IconButton.tsx";
import { Screen } from "../components/Screen.tsx";
import { Txt } from "../components/Txt.tsx";
import { useStored, useUi } from "../context.ts";
import { space } from "../theme.ts";

export interface AddressScreenProps {
  onDone: () => void;
}

export function AddressScreen({ onDone }: AddressScreenProps) {
  const { t, colors, store, api } = useUi();
  const { server } = useStored();
  // Au premier lancement, il n'y a rien derrière : pas de flèche de retour.
  const [canGoBack] = useState(server !== null);
  const [text, setText] = useState(server ? hostOf(server) : "");
  const [state, setState] = useState<"idle" | "busy" | "invalid" | "silent">("idle");
  const address = normalizeAddress(text);

  async function connect() {
    if (!address) return setState("invalid");
    setState("busy");
    try {
      store.setServer(address);
      await api().ping();
      onDone();
    } catch {
      setState("silent");
    }
  }

  const isSilent = state === "silent";
  return (
    <Screen
      footer={
        <Button
          label={isSilent ? t.retry : t.addressConnect}
          isLoading={state === "busy"}
          onPress={connect}
        />
      }
    >
      {canGoBack && <IconButton name="back" label={t.back} color={colors.text} onPress={onDone} />}
      <Txt variant="title" accessibilityRole="header">
        {isSilent ? t.addressSilentTitle : t.addressTitle}
      </Txt>
      {!isSilent && (
        <Txt variant="detail" tone="textDim">
          {t.addressBody}
        </Txt>
      )}
      <Field
        label={t.addressLabel}
        value={text}
        onChangeText={(value) => {
          setText(value);
          setState("idle");
        }}
        onSubmitEditing={connect}
        editable={state !== "busy"}
        placeholder="192.168.1.20:8000"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="go"
        help={t.addressHelp}
        error={
          state === "invalid"
            ? t.addressInvalid
            : isSilent && address
              ? t.addressSilent(hostOf(address))
              : null
        }
      />
      {isSilent && (
        <View style={styles.checks}>
          <Txt variant="detail" isStrong>
            {t.addressCheck}
          </Txt>
          {t.addressChecks.map((check) => (
            <View key={check} style={styles.check}>
              <View style={[styles.bullet, { backgroundColor: colors.accent }]} />
              <Txt variant="detail" tone="textDim" style={styles.text}>
                {check}
              </Txt>
            </View>
          ))}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  checks: { gap: space[3] },
  check: { flexDirection: "row", gap: space[3] },
  bullet: { width: space[2], height: space[2], borderRadius: space[1], marginTop: space[2] - 1 },
  text: { flex: 1 },
});
