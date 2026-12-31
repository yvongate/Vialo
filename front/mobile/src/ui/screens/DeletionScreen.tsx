/** Supprimer son compte (E06) : ce qui reste et ce qui disparaît, puis le mot de passe. L'action
 * pleine garde le compte. */
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorCode } from "../../logic/missions.ts";
import { belongsTo, sessionOf } from "../../logic/store.ts";
import { Banner } from "../components/Banner.tsx";
import { Button } from "../components/Button.tsx";
import { Field } from "../components/Field.tsx";
import { Icon } from "../components/Icon.tsx";
import { IconButton } from "../components/IconButton.tsx";
import { Screen } from "../components/Screen.tsx";
import { Txt } from "../components/Txt.tsx";
import { useStored, useUi } from "../context.ts";
import { space } from "../theme.ts";

type Failure = "silent" | "failed";

export function DeletionScreen({ onClose }: { onClose: () => void }) {
  const { t, colors, api, accounts, store, onBack } = useUi();
  const stored = useStored();
  // Gardé : la session est effacée avant que l'écran se ferme.
  const [pseudo] = useState(() => sessionOf(store.get())?.pseudo ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [failure, setFailure] = useState<Failure | null>(null);
  const [isSignedOut, setSignedOut] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [streets, setStreets] = useState(0);
  const isSending = useRef(false);

  useEffect(() => {
    let live = true;
    api()
      .countStreetsOf(pseudo)
      .then(
        (count) => live && setStreets(count),
        // Sans serveur, la phrase se passe du nombre.
        () => {},
      );
    return () => {
      live = false;
    };
  }, [pseudo, api]);

  // La demande partie, le retour ne doit pas faire croire qu'elle est annulée.
  useEffect(() => {
    if (!isBusy) return;
    return onBack(() => true);
  }, [isBusy, onBack]);

  async function submit(): Promise<void> {
    if (isSending.current) return;
    setError(password ? undefined : t.passwordMissing);
    setFailure(null);
    if (!password) return;
    isSending.current = true;
    setBusy(true);
    try {
      await accounts.deleteAccount(password);
      return onClose();
    } catch (refused) {
      const code = errorCode(refused);
      if (code === "bad_password") setError(t.deleteBadPassword);
      else if (code === "session_required") setSignedOut(true);
      else setFailure(code === "unreachable" ? "silent" : "failed");
    }
    isSending.current = false;
    setBusy(false);
  }

  if (isSignedOut) {
    return (
      <Screen footer={<Button label={t.close} onPress={onClose} />}>
        <Txt variant="title" accessibilityRole="header">
          {t.deleteSignedOutTitle}
        </Txt>
        <Txt variant="detail" tone="textDim">
          {t.deleteSignedOut}
        </Txt>
      </Screen>
    );
  }

  const reserved = stored.held
    .filter((mission) => belongsTo(mission, pseudo) && !mission.isLost)
    .map((mission) => mission.name);
  const changes = [
    { isKept: true, text: t.deleteKeepsStreets(streets) },
    { isKept: true, text: t.deleteKeepsVideos },
    { isKept: false, text: t.deleteFreesStreets(reserved) },
    { isKept: false, text: t.deleteErasesVideos },
  ];

  return (
    <Screen
      footer={
        <>
          <Button label={t.deleteKeep} isDisabled={isBusy} onPress={onClose} />
          <Button label={t.deleteConfirm} variant="danger" isLoading={isBusy} onPress={submit} />
        </>
      }
    >
      <IconButton name="back" label={t.back} color={colors.text} onPress={() => !isBusy && onClose()} />
      <Txt variant="title" accessibilityRole="header">
        {t.deleteTitle(pseudo)}
      </Txt>
      <Txt variant="detail" tone="textDim">
        {t.deleteBody}
      </Txt>
      {changes.map(({ isKept, text }) => (
        <View key={text} accessible style={styles.change}>
          <Icon name={isKept ? "check" : "close"} color={isKept ? colors.success : colors.danger} />
          <Txt variant="detail" tone="textDim" style={styles.text}>
            {text}
          </Txt>
        </View>
      ))}
      {failure && (
        <Banner
          icon={failure === "silent" ? "wifiOff" : "alert"}
          title={failure === "silent" ? t.signSilentTitle : t.signFailedTitle}
          text={failure === "silent" ? t.deleteSilent : t.deleteFailed}
          tone="danger"
        />
      )}
      {/* La touche du clavier ne supprime rien : il faut toucher le bouton. */}
      <Field
        label={t.deletePasswordLabel}
        value={password}
        onChangeText={(value) => {
          setPassword(value);
          setError(undefined);
        }}
        isSecret
        editable={!isBusy}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="current-password"
        returnKeyType="done"
        error={error}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  change: { flexDirection: "row", gap: space[3] },
  text: { flex: 1 },
});
