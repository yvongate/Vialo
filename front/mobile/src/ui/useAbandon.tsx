/** Abandonner une rue : la confirmation, puis le serveur (E02-REQ-14). */
import { useState } from "react";

import { clock, videoDuration } from "../logic/format.ts";
import type { HeldMission } from "../logic/types.ts";
import { Banner } from "./components/Banner.tsx";
import { Dialog } from "./components/Dialog.tsx";
import { useUi } from "./context.ts";

export function useAbandon() {
  const { t, missions } = useUi();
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

  const video = asked ? videoDuration(asked) : 0;
  const isBoth =
    asked?.uncut?.direction === "back" ||
    (asked?.recordings.some((recording) => recording.direction === "back") ?? false);
  return {
    ask: setAsked,
    /** La mission en cours d'abandon. */
    busy,
    banner: failure && <Banner icon="wifiOff" text={t.abandonFailed(failure)} tone="danger" />,
    dialog: asked && (
      <Dialog
        title={t.confirmTitle(asked.name)}
        body={video ? t.confirmVideo(clock(video), isBoth) : t.confirmNoVideo}
        keepLabel={t.keep}
        confirmLabel={video ? t.confirmErase : t.abandon}
        onKeep={() => setAsked(null)}
        onConfirm={() => abandon(asked)}
      />
    ),
  };
}
