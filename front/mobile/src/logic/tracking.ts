/** L'état de chaque rue filmée par ce téléphone, tel que « Mes missions » le montre (E02-REQ-16). */
import { nextTake, videoBytes } from "./format.ts";
import type { HeldMission, Line, State } from "./types.ts";
import { type Live, uploadKey } from "./uploads.ts";

export type TrackState =
  | "waiting"
  | "sending"
  | "paused"
  | "computing"
  | "done"
  | "rejected"
  | "interrupted"
  /** Le serveur ne reconnaît plus la réservation. */
  | "lost";

export interface Tracked {
  missionId: string;
  name: string;
  line: Line;
  state: TrackState;
  sentBytes: number;
  totalBytes: number;
  /** Code du refus. */
  rejection: string | null;
  /** Encore réservée par ce téléphone : elle peut s'abandonner. */
  isHeld: boolean;
  /** Rien n'est parti : la rue peut encore se refilmer. */
  canRefilm: boolean;
}

function trackHeld(mission: HeldMission, live: Live, isOnline: boolean): Tracked {
  let sentBytes = 0;
  let isSending = false;
  for (const recording of mission.recordings) {
    const key = uploadKey(mission.missionId, recording);
    const { upload, sizeBytes } = recording;
    sentBytes += upload?.isReceived ? sizeBytes : (live.sentBytes[key] ?? upload?.sentBytes ?? 0);
    isSending ||= isOnline && live.active.has(key);
  }
  const canRefilm = mission.recordings.every((recording) => !recording.upload);
  const state = mission.isLost
    ? "lost"
    : isSending
      ? "sending"
      : sentBytes > 0
        ? "paused"
        : "waiting";
  const { missionId, name, line } = mission;
  const totalBytes = videoBytes(mission);
  return {
    ...{ missionId, name, line, state, sentBytes, totalBytes, canRefilm },
    rejection: null,
    isHeld: true,
  };
}

/** Les rues filmées des deux côtés : celles encore dans le téléphone, puis celles parties au
 * serveur. */
export function trackedMissions(state: State, live: Live, isOnline: boolean): Tracked[] {
  const held = state.held
    .filter((mission) => !nextTake(mission))
    .map((mission) => trackHeld(mission, live, isOnline));
  const sent = state.sent.map(
    ({ missionId, name, line, state, rejection, sizeBytes }): Tracked => ({
      ...{ missionId, name, line, state, rejection },
      sentBytes: sizeBytes,
      totalBytes: sizeBytes,
      isHeld: false,
      canRefilm: false,
    }),
  );
  return [...held, ...sent];
}
