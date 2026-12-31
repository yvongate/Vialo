/** « Mes missions » : les rues à filmer, puis chaque rue filmée avec son état (E02-REQ-14 et 16). */
import { StyleSheet, View } from "react-native";

import { megabytes, nextTake, walkMinutes } from "../../logic/format.ts";
import { trackedMissions } from "../../logic/tracking.ts";
import type { Direction } from "../../logic/types.ts";
import { Banner } from "../components/Banner.tsx";
import { Button } from "../components/Button.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { MissionRow } from "../components/MissionRow.tsx";
import { Screen } from "../components/Screen.tsx";
import { ToFilmTrace, Trace } from "../components/Trace.tsx";
import { Txt } from "../components/Txt.tsx";
import { useLive, useServerStatus, useStored, useUi } from "../context.ts";
import { radius, space } from "../theme.ts";
import { useAbandon } from "../useAbandon.tsx";

export interface MissionsScreenProps {
  onFilm: (missionId: string, direction: Direction) => void;
  onOpenMap: () => void;
  onTrack: (missionId: string) => void;
}

export function MissionsScreen({ onFilm, onOpenMap, onTrack }: MissionsScreenProps) {
  const { t, colors } = useUi();
  const stored = useStored();
  const live = useLive();
  const status = useServerStatus(true);
  const abandon = useAbandon();

  // Ce qui reste à filmer d'abord.
  const toFilm = stored.held.filter((mission) => nextTake(mission));
  const filmed = trackedMissions(stored, live, status !== "offline");
  const isEmpty = toFilm.length === 0 && filmed.length === 0;

  return (
    <Screen hasTabs>
      <Txt variant="screen" accessibilityRole="header">
        {t.missionsTitle}
      </Txt>
      {isEmpty ? (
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
      {abandon.banner}

      {toFilm.map((mission) => {
        const direction = nextTake(mission)!;
        const isBusy = abandon.busy === mission.missionId;
        return (
          <View key={mission.missionId} style={styles.mission}>
            <View style={[styles.card, { backgroundColor: colors.accentSoft }]}>
              <Trace line={mission.line} height={96} variant="mine" />
              <Txt variant="subtitle" accessibilityRole="header">
                {mission.name}
              </Txt>
              <Txt variant="detail" tone="textDim">
                {mission.uncut
                  ? t.uncutMission
                  : direction === "out"
                    ? t.toWalk(Math.round(mission.lengthM), walkMinutes(2 * mission.lengthM))
                    : t.toReturn}
              </Txt>
              <Button
                label={mission.uncut ? t.resumeTake : t.take[direction].film}
                variant={mission.uncut ? "primary" : "film"}
                icon={mission.uncut ? undefined : "video"}
                isDisabled={isBusy}
                onPress={() => onFilm(mission.missionId, direction)}
              />
              {direction === "back" && !mission.uncut && (
                <Button
                  label={t.take.out.refilm}
                  variant="ghost"
                  isDisabled={isBusy}
                  onPress={() => onFilm(mission.missionId, "out")}
                />
              )}
            </View>
            {status === "online" && (
              <Button
                label={t.abandon}
                variant="danger"
                isLoading={isBusy}
                onPress={() => abandon.ask(mission)}
              />
            )}
          </View>
        );
      })}
      {toFilm.length > 0 && status === "offline" && (
        <Txt variant="detail" tone="textFaint">
          {t.abandonOffline}
        </Txt>
      )}

      {filmed.length > 0 && (
        <View>
          {filmed.map((mission) => (
            <MissionRow
              key={mission.missionId}
              mission={mission}
              status={t.row[mission.state](
                mission.sentBytes > 0 ? megabytes(mission.sentBytes) : 0,
                megabytes(mission.totalBytes),
              )}
              onPress={() => onTrack(mission.missionId)}
            />
          ))}
        </View>
      )}
      {abandon.dialog}
    </Screen>
  );
}

const styles = StyleSheet.create({
  mission: { gap: space[1] },
  card: { borderRadius: radius.card, padding: space[4], gap: space[2] },
});
