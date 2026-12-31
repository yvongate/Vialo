/** À propos : la version, la règle des scènes privées et les projets utilisés avec leur licence
 * (E08-REQ-10). */
import { Linking, StyleSheet, View } from "react-native";

import { CODE_URL, CREDITS } from "../../logic/credits.ts";
import { Banner } from "../components/Banner.tsx";
import { Button } from "../components/Button.tsx";
import { Header } from "../components/Header.tsx";
import { Screen } from "../components/Screen.tsx";
import { Txt } from "../components/Txt.tsx";
import { VMark } from "../components/VMark.tsx";
import { useUi } from "../context.ts";
import { palettes, radius, size, space } from "../theme.ts";

const { version } = (require("../../../app.json") as { expo: { version: string } }).expo;

export function AboutScreen({ onClose }: { onClose: () => void }) {
  const { t, colors } = useUi();
  const written: Record<string, string> = { research: t.researchOnly, freeService: t.freeService };

  return (
    <Screen>
      <Header title={t.aboutTitle} onBack={onClose} />

      <View style={styles.identity} accessible>
        {/* Le filet détache la tuile nuit du fond sombre. */}
        <View style={[styles.icon, { borderColor: colors.border }]}>
          <VMark width={40} />
        </View>
        <View>
          <Txt variant="title">Vialo</Txt>
          <Txt variant="detail" tone="textDim">
            {t.version(version)}
          </Txt>
        </View>
      </View>

      <Banner icon="lock" title={t.privateTitle} text={t.privateBody} />

      <Txt variant="subtitle" accessibilityRole="header">
        {t.builtOn}
      </Txt>
      <View>
        {CREDITS.map(([name, licence]) => (
          <View key={name} accessible style={[styles.credit, { borderBottomColor: colors.border }]}>
            <Txt variant="detail" style={styles.project}>
              <Txt variant="detail" isStrong>
                {name}
              </Txt>
              <Txt variant="detail" tone="textDim">{`  ${t.creditRoles[name]}`}</Txt>
            </Txt>
            <Txt variant="detail" tone="textDim">
              {written[licence] ?? licence}
            </Txt>
          </View>
        ))}
      </View>

      <Button label={t.seeCode} variant="second" onPress={() => void Linking.openURL(CODE_URL).catch(() => {})} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  identity: { flexDirection: "row", alignItems: "center", gap: space[4] },
  icon: {
    width: size.record,
    height: size.record,
    borderRadius: radius.card,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: palettes.immersive.bg,
  },
  credit: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[3],
    paddingVertical: space[2],
    borderBottomWidth: 1,
  },
  project: { flex: 1 },
});
