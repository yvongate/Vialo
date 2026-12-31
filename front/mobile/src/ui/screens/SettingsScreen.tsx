/** Les réglages et l'aide (E08-REQ-07), ouverts depuis l'onglet Compte. */
import { StyleSheet } from "react-native";

import { hostOf } from "../../logic/address.ts";
import type { Over } from "../../logic/navigation.ts";
import { sessionOf } from "../../logic/store.ts";
import { NOTICE_KINDS } from "../../logic/types.ts";
import { Button } from "../components/Button.tsx";
import { Header } from "../components/Header.tsx";
import { Row } from "../components/Row.tsx";
import { Screen } from "../components/Screen.tsx";
import { Txt } from "../components/Txt.tsx";
import { useStored, useUi } from "../context.ts";
import { LANG_NAMES } from "../texts.ts";
import { space } from "../theme.ts";

export interface SettingsScreenProps {
  /** Ouvre un écran au-dessus des réglages. */
  onOpen: (over: Over) => void;
  onClose: () => void;
}

export function SettingsScreen({ onOpen, onClose }: SettingsScreenProps) {
  const { t, lang } = useUi();
  const stored = useStored();
  const { theme } = stored.prefs;

  return (
    <Screen
      footer={
        sessionOf(stored) && (
          <Button label={t.deleteAccount} variant="danger" onPress={() => onOpen({ name: "deletion" })} />
        )
      }
    >
      <Header title={t.settingsTitle} onBack={onClose} />

      <Txt variant="subtitle" accessibilityRole="header" style={styles.section}>
        {t.settingsApp}
      </Txt>
      <Row
        icon="server"
        title={t.addressLabel}
        detail={stored.server ? hostOf(stored.server) : undefined}
        onPress={() => onOpen({ name: "address" })}
      />
      <Row
        icon="bell"
        title={t.notificationsTitle}
        detail={t.noticeSummary(NOTICE_KINDS.filter((kind) => stored.notices.choices[kind]))}
        onPress={() => onOpen({ name: "settings", page: "notifications" })}
      />
      <Row
        icon="globe"
        title={t.language}
        detail={LANG_NAMES[lang]}
        onPress={() => onOpen({ name: "settings", page: "language" })}
      />
      <Row
        icon="moon"
        title={t.appearance}
        detail={theme ? t.themeNames[theme] : t.likePhone}
        onPress={() => onOpen({ name: "settings", page: "appearance" })}
      />

      <Txt variant="subtitle" accessibilityRole="header" style={styles.section}>
        {t.settingsHelp}
      </Txt>
      <Row icon="video" title={t.goodHabits} onPress={() => onOpen({ name: "settings", page: "gestures" })} />
      <Row icon="route" title={t.seeIntro} onPress={() => onOpen({ name: "intro" })} />
      <Row icon="info" title={t.aboutVialo} onPress={() => onOpen({ name: "settings", page: "about" })} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: space[3] },
});
