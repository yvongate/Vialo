/** Les fichiers du téléphone, dans le dossier privé de l'application (hors sauvegarde). */
import { Directory, File, Paths } from "expo-file-system";

import type { VideoFiles } from "../logic/filming.ts";
import type { MissionFiles } from "../logic/missions.ts";
import type { StateStorage } from "../logic/store.ts";

const stateFile = () => new File(Paths.document, "vialo.json");
const nextState = () => new File(Paths.document, "vialo.json.tmp");

export const stateStorage: StateStorage = {
  read: () => [stateFile(), nextState()].filter((file) => file.exists).map((file) => file.textSync()),
  write(content) {
    const next = nextState();
    next.create({ overwrite: true });
    next.writeSync(content);
    next.moveSync(stateFile(), { overwrite: true });
  },
};

const folder = (missionId: string) => new Directory(Paths.document, "videos", missionId);

export const videoFiles: VideoFiles & MissionFiles = {
  videoUri(missionId, name) {
    folder(missionId).create({ intermediates: true, idempotent: true });
    return new File(folder(missionId), name).uri;
  },
  delete(missionId, name) {
    const file = new File(folder(missionId), name);
    if (file.exists) file.delete();
  },
  deleteMission(missionId) {
    const directory = folder(missionId);
    if (directory.exists) directory.delete();
  },
};
