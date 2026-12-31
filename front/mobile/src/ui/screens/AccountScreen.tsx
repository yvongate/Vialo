/** L'onglet Compte (E06) : son pseudo et ses rues, ou de quoi se connecter ; et le serveur. */
import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { hostOf } from "../../logic/address.ts";
import type { Street } from "../../logic/api.ts";
import type { SignMode } from "../../logic/navigation.ts";
import { sessionOf } from "../../logic/store.ts";
import { Button } from "../components/Button.tsx";
import { Screen } from "../components/Screen.tsx";
import { Trace } from "../components/Trace.tsx";
import { Txt } from "../components/Txt.tsx";
import { useStored, useUi } from "../context.ts";
import { radius, size, space } from "../theme.ts";

export interface AccountScreenProps {
  onSign: (mode: SignMode) => void;
  onOpenAddress: () => void;
  onDelete: () => void;
}

export function AccountScreen({ onSign, onOpenAddress, onDelete }: AccountScreenProps) {
  const { t, accounts } = useUi();
  const stored = useStored();
  const session = sessionOf(stored);

  return (
    <Screen
      hasTabs
      footer={
        session ? (
          <>
            <Button label={t.signOut} variant="second" icon="logout" onPress={() => void accounts.signOut()} />
            <Button label={t.deleteAccount} variant="danger" onPress={onDelete} />
          </>
        ) : (
          <>
            <Button label={t.newAccount} onPress={() => onSign("signup")} />
            <Button label={t.haveAccount} variant="link" onPress={() => onSign("signin")} />
          </>
        )
      }
    >
      <Txt variant="screen" accessibilityRole="header">
        {session ? session.pseudo : t.accountTitle}
      </Txt>
      <Txt variant="detail" tone="textDim">
        {session ? t.pseudoSigns : t.accountOut}
      </Txt>
      {session && <Streets pseudo={session.pseudo} />}
      <Txt variant="detail" isStrong>
        {t.accountServer}
      </Txt>
      <Txt tone="textDim">{stored.server && hostOf(stored.server)}</Txt>
      <Button label={t.accountChange} variant="second" onPress={onOpenAddress} />
    </Screen>
  );
}

/** Les rues de ce pseudo qui sont sur la carte, demandées au serveur. */
function Streets({ pseudo }: { pseudo: string }) {
  const { t, colors, api } = useUi();
  const { server } = useStored();
  const [streets, setStreets] = useState<Street[] | "loading" | "offline">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setStreets("loading");
    api()
      .streetsOf(pseudo)
      .then(
        (found) => live && setStreets(found),
        () => live && setStreets("offline"),
      );
    return () => {
      live = false;
    };
  }, [pseudo, server, attempt, api]);

  const note = (text: string) => (
    <Txt variant="detail" tone="textDim" accessibilityLiveRegion="polite">
      {text}
    </Txt>
  );

  return (
    <View style={styles.streets}>
      <Txt variant="action" accessibilityRole="header">
        {t.myStreets}
      </Txt>
      {streets === "loading" ? (
        <View style={styles.wait}>
          <ActivityIndicator color={colors.text} />
          {note(t.streetsLoading)}
        </View>
      ) : streets === "offline" ? (
        <>
          {note(t.streetsOffline)}
          <Button label={t.retry} variant="ghost" icon="refresh" onPress={() => setAttempt((n) => n + 1)} />
        </>
      ) : streets.length === 0 ? (
        note(t.streetsEmpty)
      ) : (
        streets.map((street) => (
          <View key={street.id} accessible style={[styles.row, { borderBottomColor: colors.border }]}>
            <View style={[styles.thumb, { backgroundColor: colors.surface }]}>
              <Trace line={street.line} height={40} variant="done" hasEnds={false} background={colors.surface} />
            </View>
            <View style={styles.text}>
              <Txt variant="action">{street.name}</Txt>
              <Txt variant="detail" tone="textDim">{`${Math.round(street.lengthM)} m`}</Txt>
            </View>
          </View>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  streets: { gap: space[2], marginVertical: space[2] },
  wait: { flexDirection: "row", alignItems: "center", gap: space[3] },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[3],
    minHeight: size.button,
    paddingVertical: space[3],
    borderBottomWidth: 1,
  },
  thumb: { width: 72, padding: space[2], borderRadius: radius.control },
  text: { flex: 1, gap: space[1] / 2 },
});
