/** La langue de l'application et de la carte (E08-REQ-08). */
import { View } from "react-native";

import { type Lang, phoneLang } from "../../logic/preferences.ts";
import { Choice } from "../components/Choice.tsx";
import { Header } from "../components/Header.tsx";
import { Screen } from "../components/Screen.tsx";
import { Txt } from "../components/Txt.tsx";
import { useStored, useUi } from "../context.ts";
import { LANG_NAMES } from "../texts.ts";

export function LanguageScreen({ onClose }: { onClose: () => void }) {
  const { t, locale, store } = useUi();
  const { prefs } = useStored();

  function choose(lang: Lang | null) {
    try {
      store.setPreferences({ lang });
    } catch {
      // Le téléphone n'a pas pu l'écrire : le choix d'avant reste coché.
    }
  }

  return (
    <Screen>
      <Header title={t.language} onBack={onClose} />
      <View accessibilityRole="radiogroup">
        <Choice
          title={t.likePhone}
          detail={LANG_NAMES[phoneLang(locale)]}
          isSelected={prefs.lang === null}
          onPress={() => choose(null)}
        />
        {(["fr", "en"] as const).map((lang) => (
          <Choice
            key={lang}
            title={LANG_NAMES[lang]}
            isSelected={prefs.lang === lang}
            onPress={() => choose(lang)}
          />
        ))}
      </View>
      <Txt variant="detail" tone="textDim">
        {t.languageNote}
      </Txt>
    </Screen>
  );
}
