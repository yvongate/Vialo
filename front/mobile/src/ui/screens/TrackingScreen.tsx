/** Le suivi d'une vidéo : en attente, en cours d'envoi, coupée, en calcul, faite, refusée ou
 * interrompue (E02-REQ-16). */
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import { megabytes } from "../../logic/format.ts";
import { errorCode } from "../../logic/missions.ts";
import { type Tracked, trackedMissions } from "../../logic/tracking.ts";
import type { Direction } from "../../logic/types.ts";
import { Banner } from "../components/Banner.tsx";
import { Button } from "../components/Button.tsx";
import { Icon } from "../components/Icon.tsx";
import { IconButton } from "../components/IconButton.tsx";
import { TRACE_OF } from "../components/MissionRow.tsx";
import { Screen } from "../components/Screen.tsx";
import { type Step, Steps } from "../components/Steps.tsx";
import { Trace } from "../components/Trace.tsx";
import { Txt } from "../components/Txt.tsx";
import { useLive, useServerStatus, useStored, useUi } from "../context.ts";
import { radius, space } from "../theme.ts";
import { useAbandon } from "../useAbandon.tsx";

export interface TrackingScreenProps {
  missionId: string;
  onClose: () => void;
  onOpenMap: () => void;
  onFilm: (missionId: string, direction: Direction) => void;
  /** Réserver à nouveau demande une session. */
  onSignIn: (missionId: string) => void;
}

export function TrackingScreen({ missionId, onClose, onOpenMap, onFilm, onSignIn }: TrackingScreenProps) {
  const { t, colors, missions, uploads } = useUi();
  const stored = useStored();
  const live = useLive();
  const status = useServerStatus(true);
  const abandon = useAbandon();
  const [isBusy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const mission = trackedMissions(stored, live, status !== "offline").find(
    (tracked) => tracked.missionId === missionId,
  );
  // Abandonnée, ou réservée à nouveau : il n'y a plus rien à suivre.
  useEffect(() => {
    if (!mission) onClose();
  }, [mission, onClose]);
  if (!mission) return null;

  const { state, name, line, sentBytes, totalBytes, rejection, isHeld, canRefilm } = mission;
  const total = megabytes(totalBytes);
  const sent = sentBytes > 0 ? megabytes(sentBytes) : 0;
  const isTransfer = state === "waiting" || state === "sending" || state === "paused";
  const background = {
    waiting: colors.surface,
    sending: colors.surface,
    paused: colors.accentSoft,
    computing: colors.successSoft,
    done: colors.successSoft,
    rejected: colors.dangerSoft,
    interrupted: colors.surface,
    lost: colors.surface,
  }[state];
  const held = stored.held.find((other) => other.missionId === missionId);

  async function search() {
    setBusy(true);
    await uploads.sync().catch(() => {});
    setBusy(false);
  }

  async function reserveAgain() {
    setFailure(null);
    setBusy(true);
    try {
      await missions.reserve(missionId);
      onClose();
    } catch (error) {
      const code = errorCode(error);
      if (code === "session_required") return onSignIn(missionId);
      setFailure(code === "mission_not_free" ? t.reserveTaken : t.reserveFailed);
      setBusy(false);
    }
  }

  const action = {
    waiting: <Button label={t.searchServer} icon="refresh" variant="second" isLoading={isBusy} onPress={search} />,
    paused: <Button label={t.retryNow} icon="refresh" isLoading={isBusy} onPress={search} />,
    sending: <Button label={t.seeMap} variant="second" onPress={onOpenMap} />,
    computing: <Button label={t.seeMap} variant="second" onPress={onOpenMap} />,
    done: <Button label={t.seeMap} variant="second" onPress={onOpenMap} />,
    rejected: <Button label={t.reserveAgain} variant="film" isLoading={isBusy} onPress={reserveAgain} />,
    interrupted: <Button label={t.backToMissions} variant="second" onPress={onClose} />,
    lost: <Button label={t.backToMissions} variant="second" onPress={onClose} />,
  }[state];

  return (
    <>
      <Screen
        footer={
          <>
            {action}
            {canRefilm &&
              (["out", "back"] as const).map((direction) => (
                <Button
                  key={direction}
                  label={t.take[direction].refilm}
                  icon="video"
                  variant="ghost"
                  onPress={() => onFilm(missionId, direction)}
                />
              ))}
            {isHeld && held && status === "online" && (
              <Button
                label={t.abandon}
                variant="danger"
                isLoading={abandon.busy === missionId}
                onPress={() => abandon.ask(held)}
              />
            )}
          </>
        }
      >
        <View style={styles.header}>
          <IconButton name="back" label={t.back} color={colors.text} onPress={onClose} />
          <Txt variant="subtitle" accessibilityRole="header" style={styles.name}>
            {name}
          </Txt>
        </View>
        <View style={[styles.art, { backgroundColor: background }]}>
          <Trace
            line={line}
            height={104}
            variant={isTransfer ? "rail" : TRACE_OF[state]}
            progress={isTransfer && totalBytes > 0 ? sentBytes / totalBytes : undefined}
            isCut={state === "paused"}
            background={background}
          />
        </View>
        {abandon.banner}
        {failure && <Banner icon="wifiOff" text={failure} tone="danger" />}
        <Txt variant="title" accessibilityRole="header" accessibilityLiveRegion="polite">
          {t.trackTitle[state](sent, total)}
        </Txt>
        <Txt variant="detail" tone="textDim">
          {state === "rejected" && `${t.refusals[rejection ?? ""] ?? t.unknownRefusal} `}
          {t.trackBody[state](sent, total)}
        </Txt>
        {isTransfer && (
          <View style={styles.figures}>
            <Txt variant="figure">{`${sent} ${t.sizeUnit}`}</Txt>
            <Txt variant="detail" tone="textDim" style={styles.total}>
              {t.outOf(total)}
            </Txt>
            {state !== "sending" && (
              <Txt variant="detail" tone="textDim">
                {state === "paused" ? t.cutShort : status === "offline" ? t.offlineShort : ""}
              </Txt>
            )}
          </View>
        )}
        {state === "rejected" ? <Tips /> : state !== "lost" && <Steps steps={stepsOf(state, t.steps)} />}
      </Screen>
      {abandon.dialog}
    </>
  );
}

function stepsOf(state: Tracked["state"], labels: ReturnType<typeof useUi>["t"]["steps"]): Step[] {
  const start: Step[] = [
    { label: labels.reserved, state: "done" },
    { label: labels.filmed, state: "done" },
  ];
  if (state === "waiting" || state === "sending" || state === "paused") {
    return [...start, { label: labels.sending, state: "current" }, { label: labels.built, state: "todo" }];
  }
  const sent: Step = { label: labels.sent, state: "done" };
  const last: Record<string, Step> = {
    computing: { label: labels.building, state: "current" },
    interrupted: { label: labels.stopped, state: "paused" },
    done: { label: labels.built, state: "done" },
  };
  return [...start, sent, last[state]];
}

/** Après un refus : quoi faire la prochaine fois. */
function Tips() {
  const { t, colors } = useUi();
  return (
    <View style={styles.tips}>
      <Txt variant="detail" isStrong accessibilityRole="header">
        {t.tipsTitle}
      </Txt>
      {t.tips.map((tip) => (
        <View key={tip} style={styles.tip}>
          <Icon name="check" color={colors.success} />
          <Txt variant="detail" tone="textDim" style={styles.name}>
            {tip}
          </Txt>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: space[2] },
  name: { flex: 1 },
  art: { borderRadius: radius.card, padding: space[3] },
  figures: { flexDirection: "row", alignItems: "baseline", gap: space[1] },
  total: { flex: 1 },
  tips: { gap: space[2] },
  tip: { flexDirection: "row", gap: space[2] },
});
