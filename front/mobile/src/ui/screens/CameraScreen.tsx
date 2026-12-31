/** La caméra : filmer l'aller puis le retour d'une rue réservée, sans le serveur (E02-REQ-04 à 07,
 * E05-REQ-07), avec un tour sur soi au départ et à l'arrivée (E05-REQ-11) et la limite de durée
 * annoncée (E05-REQ-12). Avant chaque prise, `BeforeFilming` décide si elle peut s'ouvrir. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Linking, PermissionsAndroid, StyleSheet, View } from "react-native";

import { type CameraHandle, CameraView, getCapabilities, splitter } from "../../../modules/vialo-camera/index.ts";
import { type Capabilities, createFilming, type Filming, type Metering } from "../../logic/filming.ts";
import { clock, megabytes, nextTake, videoBytes, videoDuration } from "../../logic/format.ts";
import type { Direction, HeldMission } from "../../logic/types.ts";
import { videoFiles } from "../../platform/files.ts";
import { usePlace } from "../../platform/location.ts";
import { Button } from "../components/Button.tsx";
import { CrossingArt } from "../components/CrossingArt.tsx";
import { Dialog } from "../components/Dialog.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { Icon } from "../components/Icon.tsx";
import { IconButton } from "../components/IconButton.tsx";
import { LightStatusBar } from "../components/LightStatusBar.tsx";
import { Plate } from "../components/Plate.tsx";
import { RecordButton } from "../components/RecordButton.tsx";
import { Screen } from "../components/Screen.tsx";
import { Trace } from "../components/Trace.tsx";
import { TurnRing } from "../components/TurnRing.tsx";
import { Txt } from "../components/Txt.tsx";
import { useStored, useUi } from "../context.ts";
import { palettes, radius, size, space } from "../theme.ts";
import { BeforeFilming } from "./BeforeFilming.tsx";

const dark = palettes.immersive;

export interface CameraScreenProps {
  missionId: string;
  /** Le sens à filmer en ouvrant la caméra. */
  direction: Direction;
  onClose: () => void;
}

export function CameraScreen({ missionId, direction, onClose }: CameraScreenProps) {
  const { uploads } = useUi();
  const mission = useStored().held.find((held) => held.missionId === missionId);
  // Une nouvelle session après un échec ou pour l'autre sens : la caméra repart de zéro.
  const [take, setTake] = useState({ direction, attempt: 0 });
  /** La prise pour laquelle les vérifications sont passées ; une vidéo à reprendre n'en demande
   * pas : elle est déjà filmée. */
  const [cleared, setCleared] = useState(() => (mission?.uncut?.direction === direction ? 0 : -1));
  // L'ancienne vidéo ne part pas pendant qu'on la refait, dès les écrans d'avant.
  useEffect(() => uploads.hold(missionId), [uploads, missionId]);
  if (!mission) return null;
  if (cleared !== take.attempt) {
    return (
      <BeforeFilming
        key={take.attempt}
        mission={mission}
        direction={take.direction}
        onPass={() => setCleared(take.attempt)}
        onClose={onClose}
      />
    );
  }
  return (
    <Shooting
      key={take.attempt}
      mission={mission}
      direction={take.direction}
      onClose={onClose}
      onTake={(next) => setTake({ direction: next, attempt: take.attempt + 1 })}
    />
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
  direction: Direction;
  onClose: () => void;
  /** Filmer ce sens, ou le refaire. */
  onTake: (direction: Direction) => void;
}

function Shooting({ mission, direction, onClose, onTake }: ShootingProps) {
  const { t, store, insets, onBack } = useUi();
  const text = t.take[direction];
  const onRestart = () => onTake(direction);
  /** La vidéo arrêtée à la limite est gardée : la personne l'a vu. */
  const [isKept, setKept] = useState(false);
  const view = useRef<CameraHandle>(null);
  const metering = useRef<Metering | null>(null);
  const [capabilities, setCapabilities] = useState<Capabilities | null | undefined>(undefined);
  const [isBroken, setBroken] = useState(false);
  const [isOpen, setOpen] = useState(false);
  const permission = useCameraPermission();
  // La position se demande après la caméra ; refusée, on filme quand même.
  const place = usePlace(permission === "granted", (fix) => session.located(fix));

  const session = useMemo(
    () =>
      createFilming({
        missionId: mission.missionId,
        direction,
        files: videoFiles,
        splitter,
        store,
        place: () => place.current,
        camera: {
          record: (options) => view.current!.record(options),
          stop: () => view.current!.stop(),
        },
      }),
    [mission.missionId, direction, store, place],
  );
  const filming = useSyncExternalStore(session.subscribe, session.get);
  const [isRetrying, setRetrying] = useState(false);
  /** La confirmation ouverte : effacer la vidéo pour la refilmer, ou quitter sans elle. */
  const [asked, setAsked] = useState<"drop" | "leave" | null>(null);
  async function retry() {
    setRetrying(true);
    await session.retry();
    setRetrying(false);
  }
  /** La vidéo est là et le téléphone n'a pas pu la noter : quitter la perdrait. */
  function isUnsaved(): boolean {
    const state = session.get();
    return state.phase === "uncut" && !state.isNoted;
  }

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
        if (isUnsaved()) {
          setAsked("leave");
          return true;
        }
        return phase === "recording" || phase === "starting" || phase === "saving";
      }),
    [session, onBack],
  );

  const close = (
    <IconButton
      name="close"
      label={t.close}
      color={dark.text}
      background={dark.bg}
      onPress={() => (isUnsaved() ? setAsked("leave") : onClose())}
    />
  );

  if (filming.phase === "saved") {
    const next = nextTake(mission);
    if (filming.reason === "limit" && !isKept) {
      return (
        <LimitReached
          mission={mission}
          direction={direction}
          keepLabel={next ? t.keepAndReturn : t.keepTake}
          onKeep={() => (next ? onTake(next) : setKept(true))}
          onRedo={onRestart}
        />
      );
    }
    if (next) return <Crossing filming={filming} onFilm={() => onTake(next)} onClose={onClose} />;
    return <Saved mission={mission} filming={filming} onClose={onClose} />;
  }

  const { phase } = filming;
  // Une nouvelle découpe se suit sur le même écran, sans rouvrir la caméra.
  const isUncut = phase === "uncut" || (isRetrying && phase === "saving");
  if (permission === "denied" || isBroken || phase === "failed" || phase === "tooShort" || isUncut) {
    // La vidéo déjà filmée passe avant ce qui empêcherait d'en filmer une autre.
    const [title, body, action, press] = isUncut
      ? [t.uncutTitle, t.uncutBody, t.retry, () => void retry()]
      : permission === "denied"
        ? [t.deniedTitle, t.deniedBody, t.openSettings, () => void Linking.openSettings()]
        : isBroken
          ? [t.brokenTitle, t.brokenBody, t.restart, onRestart]
          : phase === "tooShort"
            ? [t.tooShortTitle, text.tooShortBody, t.restart, onRestart]
            : [t.failedTitle, t.failedBody, t.restart, onRestart];
    const isSaving = isUncut && phase === "saving";
    return (
      <View style={[styles.fill, styles.message, { paddingTop: insets.top + space[4], paddingBottom: insets.bottom + space[4] }]}>
        {isSaving ? <View style={styles.noClose} /> : close}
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
          <Button label={action} colors={dark} isLoading={isSaving} onPress={press} />
          {isUncut && (
            <Button
              label={text.refilm}
              variant="ghost"
              colors={dark}
              isDisabled={isSaving}
              onPress={() => setAsked("drop")}
            />
          )}
        </View>
        {asked && (
          <Dialog
            title={asked === "drop" ? t.dropTitle : t.leaveTitle}
            body={asked === "drop" ? t.dropBody : t.leaveBody}
            keepLabel={asked === "drop" ? t.keepTake : t.leaveStay}
            confirmLabel={asked === "drop" ? t.dropConfirm : t.leaveConfirm}
            onKeep={() => setAsked(null)}
            onConfirm={() => {
              setAsked(null);
              session.drop();
              if (asked === "drop") onRestart();
              else onClose();
            }}
          />
        )}
      </View>
    );
  }

  const isRecording = filming.phase === "recording" || filming.phase === "saving";
  const turn = filming.phase === "recording" ? filming.turn : null;
  const degrees = filming.phase === "recording" ? filming.degrees : null;
  const metres = filming.phase === "recording" ? filming.metres : null;
  const isNearLimit = filming.phase === "recording" && filming.isNearLimit;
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
        {isNearLimit ? (
          <View style={styles.warning} accessible accessibilityLiveRegion="assertive">
            <Txt variant="action" style={styles.warningText}>
              {t.nearLimit}
            </Txt>
          </View>
        ) : (
          <Plate name={mission.name} />
        )}
        {filming.phase === "recording" && <Timer startedAt={filming.startedAt} />}
        {/* Pas de fermeture pendant que la caméra démarre ou écrit. */}
        {filming.phase === "ready" && close}
      </View>

      <View style={styles.bottom} pointerEvents="box-none">
        {degrees !== null && <TurnRing degrees={degrees} />}
        <View style={[styles.panel, { paddingBottom: insets.bottom + space[6] }]}>
          <Txt variant="subtitle" style={styles.white} accessibilityRole="header" accessibilityLiveRegion="polite">
            {turn ? t.turnTitle : isNearLimit ? text.finishTitle : isRecording ? text.walkTitle : text.startTitle}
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
              <Trace
                line={mission.line}
                height={80}
                variant="rail"
                progress={metres === null ? undefined : metres / mission.lengthM}
                progressColor="accent"
                isFromEnd={direction === "back"}
                colors={dark}
              />
              {filming.phase === "recording" && metres === null && (
                <Txt variant="detail" style={styles.dim}>
                  {t.noDistance}
                </Txt>
              )}
              {isRecording && (
                <View style={styles.figures} accessible>
                  {metres !== null && (
                    <>
                      <Txt variant="figure" style={styles.white}>{`${Math.round(metres)} m`}</Txt>
                      <Txt variant="detail" style={styles.dim}>
                        {t.outOf(Math.round(mission.lengthM))}
                      </Txt>
                    </>
                  )}
                  <Txt variant="detail" style={[styles.dim, styles.side]}>
                    {text.side}
                  </Txt>
                </View>
              )}
              {filming.phase === "saving" && (
                <Txt variant="detail" style={styles.dim} accessibilityLiveRegion="polite">
                  {t.cameraSaving}
                </Txt>
              )}
              <RecordButton
                label={isRecording ? text.stop : text.film}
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

type SavedFilming = Extract<Filming, { phase: "saved" }>;

interface LimitReachedProps {
  mission: HeldMission;
  direction: Direction;
  keepLabel: string;
  onKeep: () => void;
  onRedo: () => void;
}

/** La limite a arrêté la caméra : continuer, ou refaire ce sens (E05-REQ-12). */
function LimitReached({ mission, direction, keepLabel, onKeep, onRedo }: LimitReachedProps) {
  const { t, colors } = useUi();
  const text = t.take[direction];
  return (
    <Screen
      footer={
        <>
          <Button label={keepLabel} variant="film" icon="video" onPress={onKeep} />
          <Button label={text.refilm} variant="ghost" onPress={onRedo} />
        </>
      }
    >
      <LightStatusBar />
      <Txt variant="title" accessibilityRole="header" accessibilityLiveRegion="polite">
        {t.limitTitle}
      </Txt>
      <Txt variant="detail" tone="textDim">
        {text.limitBody}
      </Txt>
      <View style={[styles.art, { backgroundColor: colors.surface }]}>
        <Trace line={mission.line} height={104} variant="mine" background={colors.surface} />
      </View>
    </Screen>
  );
}

interface CrossingProps {
  filming: SavedFilming;
  onFilm: () => void;
  onClose: () => void;
}

/** L'aller est gardé : traverser, puis filmer le retour (E05-REQ-07). */
function Crossing({ filming, onFilm, onClose }: CrossingProps) {
  const { t } = useUi();
  const reason = t.savedReason[filming.reason];
  const body = t.crossBody(clock(filming.durationMs));
  return (
    <Screen
      footer={
        <>
          <Button label={t.take.back.film} variant="film" icon="video" onPress={onFilm} />
          <Button label={t.crossPause} variant="ghost" onPress={onClose} />
          <Txt variant="detail" tone="textFaint">
            {t.crossNote}
          </Txt>
        </>
      }
    >
      <LightStatusBar />
      <Txt variant="title" accessibilityRole="header" accessibilityLiveRegion="polite">
        {t.crossTitle}
      </Txt>
      <Txt variant="detail" tone="textDim">
        {reason ? `${reason} ${body}` : body}
      </Txt>
      <CrossingArt />
    </Screen>
  );
}

interface SavedProps {
  mission: HeldMission;
  filming: SavedFilming;
  onClose: () => void;
}

function Saved({ mission, filming, onClose }: SavedProps) {
  const { t, colors } = useUi();
  const reason = t.savedReason[filming.reason];
  const body = t.savedBody(clock(videoDuration(mission)), megabytes(videoBytes(mission)));
  return (
    <Screen footer={<Button label={t.seeMissions} onPress={onClose} />}>
      <LightStatusBar />
      <EmptyState
        art={
          <View style={[styles.art, { backgroundColor: colors.successSoft }]}>
            <Trace line={mission.line} height={140} variant="mine" isDouble background={colors.successSoft} />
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
  noClose: { height: size.touch },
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
  warning: {
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: space[4],
    borderRadius: radius.control,
    backgroundColor: dark.accent,
  },
  warningText: { color: dark.accentText },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0 },
  figures: { flexDirection: "row", alignItems: "baseline", gap: space[3] },
  side: { flex: 1, textAlign: "right" },
  panel: {
    backgroundColor: dark.bg,
    borderTopLeftRadius: radius.camera,
    borderTopRightRadius: radius.camera,
    padding: space[6],
    gap: space[3],
  },
  art: { borderRadius: radius.card, padding: space[4] },
});
