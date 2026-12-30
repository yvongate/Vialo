/** La caméra : filmer l'aller d'une rue réservée, sans le serveur (E02-REQ-04 à 07), avec un tour
 * sur soi au départ et à l'arrivée (E05-REQ-11). */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Linking, PermissionsAndroid, StyleSheet, View } from "react-native";

import { type CameraHandle, CameraView, getCapabilities, splitter } from "../../../modules/vialo-camera/index.ts";
import { type Capabilities, createFilming, type Filming, type Metering } from "../../logic/filming.ts";
import { clock, megabytes } from "../../logic/format.ts";
import type { HeldMission } from "../../logic/types.ts";
import { videoFiles } from "../../platform/files.ts";
import { usePlace } from "../../platform/location.ts";
import { Button } from "../components/Button.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { Icon } from "../components/Icon.tsx";
import { IconButton } from "../components/IconButton.tsx";
import { Plate } from "../components/Plate.tsx";
import { RecordButton } from "../components/RecordButton.tsx";
import { Screen } from "../components/Screen.tsx";
import { Trace } from "../components/Trace.tsx";
import { TurnRing } from "../components/TurnRing.tsx";
import { Txt } from "../components/Txt.tsx";
import { useStored, useUi } from "../context.ts";
import { palettes, radius, space } from "../theme.ts";

const dark = palettes.immersive;

export interface CameraScreenProps {
  missionId: string;
  onClose: () => void;
}

export function CameraScreen({ missionId, onClose }: CameraScreenProps) {
  const mission = useStored().held.find((held) => held.missionId === missionId);
  // Une nouvelle session après un échec : la caméra repart de zéro.
  const [attempt, setAttempt] = useState(0);
  if (!mission) return null;
  return (
    <Shooting key={attempt} mission={mission} onClose={onClose} onRestart={() => setAttempt(attempt + 1)} />
  );
}

/** Demande la caméra, et regarde à nouveau au retour des réglages du téléphone. */
function useCameraPermission() {
  const [permission, setPermission] = useState<"asking" | "granted" | "denied">("asking");
  useEffect(() => {
    const camera = PermissionsAndroid.PERMISSIONS.CAMERA;
    PermissionsAndroid.request(camera).then((result) =>
      setPermission(result === PermissionsAndroid.RESULTS.GRANTED ? "granted" : "denied"),
    );
    const listener = AppState.addEventListener("change", async (state) => {
      if (state === "active" && (await PermissionsAndroid.check(camera))) setPermission("granted");
    });
    return () => listener.remove();
  }, []);
  return permission;
}

interface ShootingProps {
  mission: HeldMission;
  onClose: () => void;
  onRestart: () => void;
}

function Shooting({ mission, onClose, onRestart }: ShootingProps) {
  const { t, store, uploads, insets, onBack } = useUi();
  const view = useRef<CameraHandle>(null);
  const metering = useRef<Metering | null>(null);
  const [capabilities, setCapabilities] = useState<Capabilities | null | undefined>(undefined);
  const [isBroken, setBroken] = useState(false);
  const [isOpen, setOpen] = useState(false);
  const permission = useCameraPermission();
  // La position se demande après la caméra ; refusée, on filme quand même.
  const place = usePlace(permission === "granted");

  // L'ancienne vidéo ne part pas pendant qu'on la refait.
  useEffect(() => uploads.hold(mission.missionId), [uploads, mission.missionId]);

  const session = useMemo(
    () =>
      createFilming({
        missionId: mission.missionId,
        files: videoFiles,
        splitter,
        store,
        place: () => place.current,
        camera: {
          record: (options) => view.current!.record(options),
          stop: () => view.current!.stop(),
        },
      }),
    [mission.missionId, store, place],
  );
  const filming = useSyncExternalStore(session.subscribe, session.get);

  useEffect(() => {
    // Sans réponse du module, tout reste en automatique.
    getCapabilities().then(setCapabilities, () => setCapabilities(null));
  }, []);

  // Pendant l'enregistrement, le retour l'arrête et garde la vidéo.
  useEffect(
    () =>
      onBack(() => {
        const { phase } = session.get();
        if (phase === "recording") session.stop();
        return phase === "recording" || phase === "starting" || phase === "saving";
      }),
    [session, onBack],
  );

  const close = (
    <IconButton name="close" label={t.close} color={dark.text} background={dark.bg} onPress={onClose} />
  );

  if (filming.phase === "saved") return <Saved mission={mission} filming={filming} onClose={onClose} />;

  const { phase } = filming;
  if (permission === "denied" || isBroken || phase === "failed" || phase === "tooShort" || phase === "uncut") {
    const [title, body, action, press] =
      permission === "denied"
        ? [t.deniedTitle, t.deniedBody, t.openSettings, () => void Linking.openSettings()]
        : isBroken
          ? [t.brokenTitle, t.brokenBody, t.restart, onRestart]
          : phase === "tooShort"
            ? [t.tooShortTitle, t.tooShortBody, t.restart, onRestart]
            : phase === "uncut"
              ? [t.uncutTitle, t.uncutBody, t.retry, () => void session.retry()]
              : [t.failedTitle, t.failedBody, t.restart, onRestart];
    return (
      <View style={[styles.fill, styles.message, { paddingTop: insets.top + space[4], paddingBottom: insets.bottom + space[4] }]}>
        {close}
        <View style={styles.fill}>
          <View style={styles.spacer} />
          <Icon name="video" color={dark.accentLine} />
          <Txt variant="title" style={styles.white} accessibilityRole="header">
            {title}
          </Txt>
          <Txt variant="detail" style={styles.dim}>
            {body}
          </Txt>
          <View style={styles.spacer} />
          <Button label={action} colors={dark} onPress={press} />
        </View>
      </View>
    );
  }

  const isRecording = filming.phase === "recording" || filming.phase === "saving";
  const turn = filming.phase === "recording" ? filming.turn : null;
  const degrees = filming.phase === "recording" ? filming.degrees : null;
  return (
    <View style={styles.fill}>
      {permission === "granted" && (
        <CameraView
          ref={view}
          style={StyleSheet.absoluteFill}
          onCameraReady={() => setOpen(true)}
          onMetering={({ nativeEvent }) => {
            metering.current = nativeEvent;
          }}
          onTurn={({ nativeEvent }) => session.turned(nativeEvent.yawDegrees)}
          onRecordingFinished={({ nativeEvent }) => void session.finished(nativeEvent)}
          onCameraError={() => {
            if (session.get().phase === "ready") setBroken(true);
            else session.failed();
          }}
        />
      )}

      <View style={[styles.top, { paddingTop: insets.top + space[3] }]}>
        <Plate name={mission.name} />
        {filming.phase === "recording" && <Timer startedAt={filming.startedAt} />}
        {/* Pas de fermeture pendant que la caméra démarre ou écrit. */}
        {filming.phase === "ready" && close}
      </View>

      <View style={styles.bottom} pointerEvents="box-none">
        {degrees !== null && <TurnRing degrees={degrees} />}
        <View style={[styles.panel, { paddingBottom: insets.bottom + space[6] }]}>
          <Txt variant="subtitle" style={styles.white} accessibilityRole="header" accessibilityLiveRegion="polite">
            {turn ? t.turnTitle : isRecording ? t.cameraWalkTitle : t.cameraStartTitle}
          </Txt>
          {turn ? (
            <>
              <Txt variant="detail" style={styles.dim}>
                {t.turnBody}
              </Txt>
              {degrees !== null && (
                <View style={styles.figures} accessible>
                  <Txt variant="screen" style={styles.white}>{`${degrees}°`}</Txt>
                  <Txt variant="detail" style={styles.dim}>
                    {t.turnOf}
                  </Txt>
                </View>
              )}
              <Button
                label={degrees === null ? t.turnContinue : t.turnSkip}
                variant="second"
                colors={dark}
                onPress={() => void session.endTurn()}
              />
            </>
          ) : (
            <>
              {!isRecording && (
                <Txt variant="detail" style={styles.dim}>
                  {t.cameraStartBody}
                </Txt>
              )}
              <Trace line={mission.line} height={80} variant="rail" colors={dark} />
              {isRecording && (
                <Txt variant="detail" style={styles.dim}>
                  {t.cameraOut}
                </Txt>
              )}
              {filming.phase === "saving" && (
                <Txt variant="detail" style={styles.dim} accessibilityLiveRegion="polite">
                  {t.cameraSaving}
                </Txt>
              )}
              <RecordButton
                label={isRecording ? t.cameraStop : t.filmOut}
                isRecording={isRecording}
                isDisabled={
                  !isOpen ||
                  capabilities === undefined ||
                  filming.phase === "starting" ||
                  filming.phase === "saving"
                }
                onPress={() =>
                  isRecording ? session.finish() : void session.record(capabilities ?? null, metering.current)
                }
              />
            </>
          )}
        </View>
      </View>
    </View>
  );
}

/** Le chronomètre, en haut à droite, avec le témoin d'enregistrement. */
function Timer({ startedAt }: { startedAt: number }) {
  const { t } = useUi();
  const [now, setNow] = useState(startedAt);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const elapsed = clock(Math.max(0, now - startedAt));
  return (
    <View style={styles.timer} accessible accessibilityLabel={t.recording(elapsed)}>
      <View style={styles.dot} />
      <Txt variant="subtitle" style={styles.white}>
        {elapsed}
      </Txt>
    </View>
  );
}

interface SavedProps {
  mission: HeldMission;
  filming: Extract<Filming, { phase: "saved" }>;
  onClose: () => void;
}

function Saved({ mission, filming, onClose }: SavedProps) {
  const { t, colors } = useUi();
  const reason = t.savedReason[filming.reason];
  const body = t.savedBody(clock(filming.durationMs), megabytes(filming.sizeBytes));
  return (
    <Screen footer={<Button label={t.seeMissions} onPress={onClose} />}>
      <EmptyState
        art={
          <View style={[styles.art, { backgroundColor: colors.successSoft }]}>
            <Trace line={mission.line} height={140} variant="filmed" />
          </View>
        }
        title={t.savedTitle(mission.name)}
        body={reason ? `${reason} ${body}` : body}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: dark.bg },
  message: { paddingHorizontal: space[6] },
  spacer: { flex: 1, minHeight: space[5] },
  white: { color: dark.text },
  dim: { color: dark.textDim },
  top: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: space[3],
    paddingHorizontal: space[4],
  },
  timer: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[2],
    backgroundColor: dark.bg,
    borderRadius: radius.control,
    paddingHorizontal: space[3],
    minHeight: 44,
  },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: dark.record },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0 },
  figures: { flexDirection: "row", alignItems: "baseline", gap: space[3] },
  panel: {
    backgroundColor: dark.bg,
    borderTopLeftRadius: radius.camera,
    borderTopRightRadius: radius.camera,
    padding: space[6],
    gap: space[3],
  },
  art: { borderRadius: radius.card, padding: space[4] },
});
