/** Le module d'envoi (tus). La logique de la reprise est dans `src/logic/uploads.ts`. */
import { requireNativeModule } from "expo";

import type { UploaderPort, UploadEvent, UploadJob } from "../../src/logic/uploads.ts";

interface Upload {
  enqueue(job: UploadJob): Promise<void>;
  cancel(key: string): Promise<void>;
  active(): Promise<string[]>;
  addListener(name: string, listener: (body: never) => void): { remove(): void };
}

const native = () => requireNativeModule<Upload>("VialoUpload");

export const uploader: UploaderPort = {
  enqueue: async (job) => native().enqueue(job),
  cancel: async (key) => native().cancel(key),
  active: async () => native().active(),
};

const EVENTS = {
  onUploadUrl: "url",
  onUploadProgress: "progress",
  onUploadFinished: "finished",
  onUploadFailed: "failed",
} as const;

/** Rend de quoi arrêter d'écouter. */
export function onUploadEvent(handler: (event: UploadEvent) => void): () => void {
  const listeners = Object.entries(EVENTS).map(([name, type]) =>
    native().addListener(name, (body) => handler({ ...(body as object), type } as UploadEvent)),
  );
  return () => listeners.forEach((listener) => listener.remove());
}
