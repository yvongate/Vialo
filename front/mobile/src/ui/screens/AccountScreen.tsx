/** L'onglet Compte : pour l'instant, le serveur. Les comptes viennent ensuite (E06). */
import { hostOf } from "../../logic/address.ts";
import { Button } from "../components/Button.tsx";
import { Screen } from "../components/Screen.tsx";
import { Txt } from "../components/Txt.tsx";
import { useStored, useUi } from "../context.ts";

export function AccountScreen({ onOpenAddress }: { onOpenAddress: () => void }) {
  const { t } = useUi();
  const { server } = useStored();
  return (
    <Screen hasTabs>
      <Txt variant="screen" accessibilityRole="header">
        {t.accountTitle}
      </Txt>
      <Txt variant="detail" isStrong>
        {t.accountServer}
      </Txt>
      <Txt tone="textDim">{server && hostOf(server)}</Txt>
      <Button label={t.accountChange} variant="second" onPress={onOpenAddress} />
    </Screen>
  );
}
