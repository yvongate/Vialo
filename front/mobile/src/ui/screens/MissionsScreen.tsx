/** « Mes missions » : les rues réservées, leur vidéo, et l'abandon (E02-REQ-04 et 14). */
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { clock, megabytes, outward, walkMinutes } from "../../logic/format.ts";
import type { HeldMission } from "../../logic/types.ts";
import { Banner } from "../components/Banner.tsx";
import { Button } from "../components/Button.tsx";
import { Dialog } from "../components/Dialog.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { Screen } from "../components/Screen.tsx";
import { ToFilmTrace, Trace } from "../components/Trace.tsx";
import { Txt } from "../components/Txt.tsx";
import { useServerStatus, useStored, useUi } from "../context.ts";
import { radius, space } from "../theme.ts";

export interface MissionsScreenProps {
  onFilm: (missionId: string) => void;
  onOpenMap: () => void;
}

export function MissionsScreen({ onFilm, onOpenMap }: MissionsScreenProps) {
  const { t, colors, missions } = useUi();
  const { held } = useStored();
  const status = useServerStatus(true);
  const [asked, setAsked] = useState<HeldMission | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  async function abandon(mission: HeldMission) {
    setAsked(null);
    setFailure(null);
    setBusy(mission.missionId);
    await missions.abandon(mission.missionId).catch(() => setFailure(mission.name));
    setBusy(null);
  }

  // Ce qui reste à filmer d'abord.
  const sorted = [...held].sort((a, b) => Number(!!outward(a)) - Number(!!outward(b)));
  const video = asked && outward(asked);

  return (
    <Screen hasTabs>
      <Txt variant="screen" accessibilityRole="header">
        {t.missionsTitle}
      </Txt>
      {held.length === 0 ? (
        <EmptyState art={<ToFilmTrace />} title={t.emptyTitle} body={t.emptyBody}>
          <Button label={t.openMap} onPress={onOpenMap} />
        </EmptyState>
      ) : (
        <Banner
          icon={status === "online" ? "wifi" : "wifiOff"}
          text={t[status]}
          tone={status === "online" ? "success" : "neutral"}
        />
      )}
      {failure && <Banner icon="wifiOff" text={t.abandonFailed(failure)} tone="danger" />}

      {sorted.map((mission) => {
        const recording = outward(mission);
        return (
          <View key={mission.missionId} style={styles.mission}>
            <View
              style={[styles.card, { backgroundColor: recording ? colors.surface : colors.accentSoft }]}
            >
              <Trace line={mission.line} height={96} variant={recording ? "filmed" : "mine"} />
              <Txt variant="subtitle" accessibilityRole="header">
                {mission.name}
              </Txt>
              <Txt variant="detail" tone="textDim">
                {recording
                  ? `${t.filmed(clock(recording.durationMs), megabytes(recording.sizeBytes))}. ${t.waiting}`
                  : t.toWalk(Math.round(mission.lengthM), walkMinutes(mission.lengthM))}
              </Txt>
              <Button
                label={recording ? t.refilmOut : t.filmOut}
                variant={recording ? "second" : "film"}
                icon="video"
                isDisabled={busy === mission.missionId}
                onPress={() => onFilm(mission.missionId)}
              />
            </View>
            {status === "online" && (
              <Button
                label={t.abandon}
                variant="danger"
                isLoading={busy === mission.missionId}
                onPress={() => setAsked(mission)}
              />
            )}
          </View>
        );
      })}
      {held.length > 0 && status === "offline" && (
        <Txt variant="detail" tone="textFaint">
          {t.abandonOffline}
        </Txt>
      )}

      {asked && (
        <Dialog
          title={t.confirmTitle(asked.name)}
          body={video ? t.confirmVideo(clock(video.durationMs)) : t.confirmNoVideo}
          keepLabel={t.keep}
          confirmLabel={video ? t.confirmErase : t.abandon}
          onKeep={() => setAsked(null)}
          onConfirm={() => abandon(asked)}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  mission: { gap: space[1] },
  card: { borderRadius: radius.card, padding: space[4], gap: space[2] },
});
