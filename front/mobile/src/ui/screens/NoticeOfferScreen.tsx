/** La proposition des notifications, après la première rue filmée (E08-REQ-11). Elle montre celle
 * qui arrivera, avec le nom de la rue. */
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { nextTake } from "../../logic/format.ts";
import { Button } from "../components/Button.tsx";
import { Screen } from "../components/Screen.tsx";
import { Txt } from "../components/Txt.tsx";
import { VMark } from "../components/VMark.tsx";
import { useStored, useUi } from "../context.ts";
import { palettes, radius, size, space } from "../theme.ts";

export function NoticeOfferScreen({ onDone }: { onDone: () => void }) {
  const { t, colors, notices, onBack } = useUi();
  const { held, sent } = useStored();
  const [isAsking, setAsking] = useState(false);
  const street = held.find((mission) => !nextTake(mission))?.name ?? sent[0]?.name ?? "";

  async function answer(isAccepted: boolean) {
    setAsking(true);
    // Si le téléphone ne peut pas noter la réponse, la question reviendra au prochain lancement.
    await (isAccepted ? notices.accept() : notices.decline()).catch(() => {});
    onDone();
  }

  // Le retour d'Android vaut « Non merci ».
  const refuse = useRef(() => {});
  refuse.current = () => void answer(false);
  useEffect(
    () =>
      onBack(() => {
        refuse.current();
        return true;
      }),
    [onBack],
  );

  const now = new Date();
  const time = `${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}`;

  return (
    <Screen
      footer={
        <>
          <Button label={t.offerAccept} isLoading={isAsking} onPress={() => void answer(true)} />
          <Button label={t.offerDecline} variant="ghost" isDisabled={isAsking} onPress={() => void answer(false)} />
        </>
      }
    >
      <View style={styles.content}>
        <View style={[styles.stage, { backgroundColor: colors.successSoft }]}>
          <View style={[styles.sample, { backgroundColor: colors.surfaceFloat }]} accessible>
            <View style={styles.icon}>
              <VMark width={22} />
            </View>
            <View style={styles.text}>
              <View style={styles.line}>
                <Txt variant="detail" tone="textDim">
                  Vialo
                </Txt>
                <Txt variant="detail" tone="textDim">
                  {time}
                </Txt>
              </View>
              <Txt variant="detail" isStrong>
                {t.notices.ready.title(street)}
              </Txt>
              <Txt variant="detail" tone="textDim">
                {t.notices.ready.body}
              </Txt>
            </View>
          </View>
        </View>
        <Txt variant="title" accessibilityRole="header">
          {t.offerTitle}
        </Txt>
        <Txt tone="textDim">{t.offerBody}</Txt>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { flex: 1, justifyContent: "center", gap: space[4] },
  stage: { borderRadius: radius.sheet, padding: space[4], paddingVertical: space[8] },
  sample: {
    flexDirection: "row",
    gap: space[3],
    padding: space[3],
    borderRadius: radius.card,
    boxShadow: "0 2px 14px rgba(19, 35, 28, 0.14)",
  },
  icon: {
    width: size.touch,
    height: size.touch,
    borderRadius: size.touch / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: palettes.immersive.bg,
  },
  text: { flex: 1 },
  line: { flexDirection: "row", justifyContent: "space-between" },
});
