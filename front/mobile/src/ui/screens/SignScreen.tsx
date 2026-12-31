/** Créer un compte, se connecter ou retrouver l'accès avec un code (E06), puis réserver la rue
 * choisie sans revenir en arrière. */
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { codeDigits, formatCode } from "../../logic/accounts.ts";
import { errorCode } from "../../logic/missions.ts";
import type { SignMode } from "../../logic/navigation.ts";
import { Banner } from "../components/Banner.tsx";
import { Button } from "../components/Button.tsx";
import { Field } from "../components/Field.tsx";
import { IconButton } from "../components/IconButton.tsx";
import { Screen } from "../components/Screen.tsx";
import { Txt } from "../components/Txt.tsx";
import { useUi } from "../context.ts";
import { space } from "../theme.ts";

export interface SignScreenProps {
  mode: SignMode;
  /** La rue à réserver une fois connecté. */
  missionId: string | null;
  onClose: () => void;
}

type Mode = SignMode | "reset";
type Failure = "refused" | "silent" | "failed";

export function SignScreen({ mode: startMode, missionId, onClose }: SignScreenProps) {
  const { t, colors, api, accounts, missions, onBack } = useUi();
  const [mode, setMode] = useState<Mode>(startMode);
  const [code, setCode] = useState("");
  const [pseudo, setPseudo] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ pseudo?: string; code?: string; password?: string }>({});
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
    else if (code === "bad_reset_code") setErrors({ code: t.codeRefused });
    else if (code === "reset_code_expired") setErrors({ code: t.codeExpired });
    else setFailure(code === "unreachable" ? "silent" : "failed");
  }

  async function send(): Promise<void> {
    try {
      if (mode === "signup" && created.current !== pseudo) {
        await accounts.create(pseudo, password);
        created.current = pseudo;
      }
      if (mode === "reset") await accounts.resetPassword(pseudo, codeDigits(code), password);
      else await accounts.signIn(pseudo, password);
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
      code: mode === "reset" && codeDigits(code).length < 6 ? t.codeMissing : undefined,
      password: password ? undefined : t.passwordMissing,
    };
    setErrors(missing);
    setFailure(null);
    if (missing.pseudo || missing.code || missing.password) return;
    isSending.current = true;
    setBusy(true);
    await send();
    isSending.current = false;
    setBusy(false);
  }

  function show(next: Mode): void {
    // L'ancien mot de passe et le nouveau ne se reprennent pas l'un pour l'autre.
    if (next === "reset" || mode === "reset") {
      setPassword("");
      setCode("");
    }
    setMode(next);
    setErrors({});
    setFailure(null);
  }

  /** Du code de secours, le retour ramène à la connexion. */
  const isStepBack = mode === "reset" && !isBusy;
  const goBack = () => (isStepBack ? show("signin") : onClose());
  useEffect(() => {
    if (!isStepBack) return;
    return onBack(() => {
      show("signin");
      return true;
    });
  }, [isStepBack, onBack]);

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
  const isReset = mode === "reset";
  const named = missionId ? t.aStreet(street) : null;
  const action = {
    signup: missionId ? t.createAndReserve : t.createAccount,
    signin: missionId ? t.signInAndReserve : t.signIn,
    reset: missionId ? t.changeAndReserve : t.changeAndSignIn,
  }[mode];
  const title = { signup: t.signupTitle, signin: t.signinTitle, reset: t.resetTitle }[mode];
  const body = isReset
    ? errors.code === t.codeExpired
      ? t.resetBodyExpired
      : t.resetBody
    : isNew
      ? t.signupBody(named)
      : t.signinBody(named);
  const banner = failure && {
    refused: [t.signRefusedTitle, t.signRefused],
    silent: [t.signSilentTitle, t.signSilent],
    failed: [t.signFailedTitle, t.signFailed],
  }[failure];
  const link = (label: string, next: Mode) => (
    <Button label={label} variant="link" isDisabled={isBusy} onPress={() => show(next)} />
  );

  return (
    <Screen
      footer={
        <>
          {/* Orange seulement quand l'action réserve une rue (DESIGN.md). */}
          <Button label={action} variant={missionId ? "film" : "primary"} isLoading={isBusy} onPress={submit} />
          {isNew && link(t.haveAccount, "signin")}
          {mode === "signin" && (
            <View style={styles.links}>
              {link(t.forgotPassword, "reset")}
              {link(t.newAccount, "signup")}
            </View>
          )}
        </>
      }
    >
      <IconButton name="back" label={t.back} color={colors.text} onPress={goBack} />
      <Txt variant="title" accessibilityRole="header">
        {title}
      </Txt>
      <Txt variant="detail" tone="textDim">
        {body}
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
      {isReset && (
        <Field
          label={t.codeLabel}
          value={code}
          onChangeText={(value) => {
            setCode(formatCode(value));
            setErrors((current) => ({ ...current, code: undefined }));
          }}
          placeholder="000 000"
          keyboardType="number-pad"
          maxLength={7}
          editable={!isBusy}
          autoComplete="off"
          error={errors.code}
        />
      )}
      <Field
        // D'un écran à l'autre, l'œil se referme.
        key={isReset ? "new" : "password"}
        label={isReset ? t.newPasswordLabel : t.passwordLabel}
        value={password}
        onChangeText={(value) => {
          setPassword(value);
          setErrors((current) => ({ ...current, password: undefined }));
        }}
        isSecret
        editable={!isBusy}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete={mode === "signin" ? "current-password" : "new-password"}
        returnKeyType="go"
        onSubmitEditing={submit}
        help={isNew ? t.passwordHelp : undefined}
        error={errors.password}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  links: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-around", gap: space[2] },
});
