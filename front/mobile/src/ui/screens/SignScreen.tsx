/** Créer un compte ou se connecter (E06), puis réserver la rue choisie sans revenir en arrière. */
import { useEffect, useRef, useState } from "react";

import { errorCode } from "../../logic/missions.ts";
import type { SignMode } from "../../logic/navigation.ts";
import { Banner } from "../components/Banner.tsx";
import { Button } from "../components/Button.tsx";
import { Field } from "../components/Field.tsx";
import { IconButton } from "../components/IconButton.tsx";
import { Screen } from "../components/Screen.tsx";
import { Txt } from "../components/Txt.tsx";
import { useUi } from "../context.ts";

export interface SignScreenProps {
  mode: SignMode;
  /** La rue à réserver une fois connecté. */
  missionId: string | null;
  onClose: () => void;
}

type Failure = "refused" | "silent" | "failed";

export function SignScreen({ mode: startMode, missionId, onClose }: SignScreenProps) {
  const { t, colors, api, accounts, missions } = useUi();
  const [mode, setMode] = useState(startMode);
  const [pseudo, setPseudo] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ pseudo?: string; password?: string }>({});
  const [failure, setFailure] = useState<Failure | null>(null);
  const [isBusy, setBusy] = useState(false);
  const [notReserved, setNotReserved] = useState<string | null>(null);
  const [street, setStreet] = useState<string | null>(null);
  /** Le compte déjà créé : si seule la connexion a échoué, il ne se recrée pas. */
  const created = useRef<string | null>(null);
  const isSending = useRef(false);
  /** Après un retour en arrière, la réponse ne doit pas fermer l'écran ouvert entre-temps. */
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);
  const done = () => {
    if (isOpen.current) onClose();
  };

  useEffect(() => {
    if (!missionId) return;
    let live = true;
    api()
      .mission(missionId)
      .then(
        (mission) => live && setStreet(mission.name),
        () => {},
      );
    return () => {
      live = false;
    };
  }, [missionId, api]);

  function refuse(code: string): void {
    if (code === "pseudo_taken") setErrors({ pseudo: t.pseudoTaken });
    else if (code === "invalid_pseudo") setErrors({ pseudo: t.pseudoInvalid });
    else if (code === "invalid_password") setErrors({ password: t.passwordInvalid });
    else if (code === "bad_credentials") setFailure("refused");
    else setFailure(code === "unreachable" ? "silent" : "failed");
  }

  async function send(): Promise<void> {
    try {
      if (mode === "signup" && created.current !== pseudo) {
        await accounts.create(pseudo, password);
        created.current = pseudo;
      }
      await accounts.signIn(pseudo, password);
    } catch (error) {
      return refuse(errorCode(error));
    }
    if (!missionId) return done();
    try {
      await missions.reserve(missionId);
      done();
    } catch (error) {
      setNotReserved(errorCode(error) === "mission_not_free" ? t.reserveTaken : t.reserveFailed);
    }
  }

  async function submit(): Promise<void> {
    // La touche du clavier et le bouton peuvent partir ensemble.
    if (isSending.current) return;
    const missing = {
      pseudo: pseudo.trim() ? undefined : t.pseudoMissing,
      password: password ? undefined : t.passwordMissing,
    };
    setErrors(missing);
    setFailure(null);
    if (missing.pseudo || missing.password) return;
    isSending.current = true;
    setBusy(true);
    await send();
    isSending.current = false;
    setBusy(false);
  }

  function swap(): void {
    setMode(mode === "signup" ? "signin" : "signup");
    setErrors({});
    setFailure(null);
  }

  if (notReserved) {
    return (
      <Screen footer={<Button label={t.close} onPress={onClose} />}>
        <Txt variant="title" accessibilityRole="header">
          {t.signedTitle(pseudo.trim())}
        </Txt>
        <Banner icon="alert" text={notReserved} tone="danger" />
      </Screen>
    );
  }

  const isNew = mode === "signup";
  const named = missionId ? t.aStreet(street) : null;
  const action = isNew
    ? missionId
      ? t.createAndReserve
      : t.createAccount
    : missionId
      ? t.signInAndReserve
      : t.signIn;
  const banner = failure && {
    refused: [t.signRefusedTitle, t.signRefused],
    silent: [t.signSilentTitle, t.signSilent],
    failed: [t.signFailedTitle, t.signFailed],
  }[failure];

  return (
    <Screen
      footer={
        <>
          {/* Orange seulement quand l'action réserve une rue (DESIGN.md). */}
          <Button label={action} variant={missionId ? "film" : "primary"} isLoading={isBusy} onPress={submit} />
          <Button
            label={isNew ? t.haveAccount : t.newAccount}
            variant="link"
            isDisabled={isBusy}
            onPress={swap}
          />
        </>
      }
    >
      <IconButton name="back" label={t.back} color={colors.text} onPress={onClose} />
      <Txt variant="title" accessibilityRole="header">
        {isNew ? t.signupTitle : t.signinTitle}
      </Txt>
      <Txt variant="detail" tone="textDim">
        {isNew ? t.signupBody(named) : t.signinBody(named)}
      </Txt>
      {banner && <Banner icon="alert" title={banner[0]} text={banner[1]} tone="danger" />}
      <Field
        label={t.pseudoLabel}
        value={pseudo}
        onChangeText={(value) => {
          setPseudo(value);
          setErrors((current) => ({ ...current, pseudo: undefined }));
        }}
        editable={!isBusy}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete={isNew ? "username-new" : "username"}
        help={isNew ? t.pseudoHelp : undefined}
        error={errors.pseudo}
      />
      <Field
        label={t.passwordLabel}
        value={password}
        onChangeText={(value) => {
          setPassword(value);
          setErrors((current) => ({ ...current, password: undefined }));
        }}
        isSecret
        editable={!isBusy}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete={isNew ? "new-password" : "current-password"}
        returnKeyType="go"
        onSubmitEditing={submit}
        help={isNew ? t.passwordHelp : undefined}
        error={errors.password}
      />
    </Screen>
  );
}
