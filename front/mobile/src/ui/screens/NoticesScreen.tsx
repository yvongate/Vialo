/** Les réglages des notifications (E08-REQ-13) : chaque annonce s'active ou se coupe. */
import { useCallback, useEffect, useState } from "react";
import { AppState, Linking, View } from "react-native";

import { NOTICE_KINDS, type NoticeKind } from "../../logic/types.ts";
import { Banner } from "../components/Banner.tsx";
import { Button } from "../components/Button.tsx";
import { Header } from "../components/Header.tsx";
import { Screen } from "../components/Screen.tsx";
import { Toggle } from "../components/Toggle.tsx";
import { useStored, useUi } from "../context.ts";

export function NoticesScreen({ onClose }: { onClose: () => void }) {
  const { t, notices } = useUi();
  const { choices } = useStored().notices;
  const [isAllowed, setAllowed] = useState(true);

  const read = useCallback(() => void notices.isAllowed().then(setAllowed, () => {}), [notices]);
  useEffect(() => {
    read();
    // Au retour des réglages du téléphone.
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") read();
    });
    return () => listener.remove();
  }, [read]);

  async function choose(kind: NoticeKind, isOn: boolean) {
    // Si le téléphone ne peut pas l'écrire, le choix d'avant reste affiché.
    await notices.choose(kind, isOn).catch(() => {});
    read();
  }

  async function allow() {
    const permission = await notices.allow().catch(() => null);
    if (permission === "blocked") await Linking.openSettings().catch(() => {});
    read();
  }

  const isBlocked = !isAllowed && NOTICE_KINDS.some((kind) => choices[kind]);

  return (
    <Screen>
      <Header title={t.notificationsTitle} onBack={onClose} />
      <View>
        {NOTICE_KINDS.map((kind) => (
          <Toggle
            key={kind}
            title={t.noticeOptions[kind].name}
            detail={t.noticeOptions[kind].body}
            isOn={choices[kind]}
            onChange={(isOn) => void choose(kind, isOn)}
          />
        ))}
      </View>
      {isBlocked && (
        <>
          <Banner icon="alert" title={t.noticeBlockedTitle} text={t.noticeBlocked} tone="danger" />
          <Button label={t.noticeAllow} variant="second" onPress={() => void allow()} />
        </>
      )}
      <Banner icon="wifi" title={t.noticeWifiTitle} text={t.noticeWifi} />
    </Screen>
  );
}
