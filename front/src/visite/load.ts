/** Ce que la visite lit : la mission, puis `manifest.json` et le fichier de scène. */
import { type Mission, type Neighbor, scenesOf, type Way } from "../common/api.ts";
import type { PathPoint } from "../route.ts";

/** manifest.json, écrit par le worker (back/worker/src/vialo_worker/contracts.py). */
export interface Manifest {
  schema_version: number;
  scene_file: string;
  path: PathPoint[];
  horizontal_fov_deg: number;
  vertical_fov_deg: number;
  anonymized: boolean;
}

/** Pourquoi la rue ne s'ouvre pas. `display` : la scène est là, l'appareil ne l'affiche pas. */
export type Failure = "missing" | "unreachable" | "version" | "display";

export class LoadError extends Error {
  readonly failure: Failure;

  constructor(failure: Failure) {
    super(`La rue ne s'ouvre pas : ${failure}`);
    this.failure = failure;
  }
}

export const failureOf = (error: unknown): Failure =>
  error instanceof LoadError ? error.failure : "display";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const WAIT_MS = 10_000;

const unreachable = (): never => {
  throw new LoadError("unreachable");
};

async function ask(fetcher: Fetch, url: string, init?: RequestInit): Promise<Response> {
  const response = await fetcher(url, init).catch(unreachable);
  if (response.status >= 500) return unreachable();
  // Le serveur de développement répond sa page à un fichier absent.
  if (!response.ok || response.headers.get("content-type")?.includes("text/html")) {
    throw new LoadError("missing");
  }
  return response;
}

/** `folders` : les scènes de chaque sens, dans l'ordre de la marche ; vide s'il n'y en a pas à
 * visiter. */
export async function readStreet(
  missionId: string,
  fetcher: Fetch,
): Promise<{ name: string; author: string | null; folders: Record<Way, string[]> }> {
  const url = `/api/missions/${encodeURIComponent(missionId)}`;
  const init: RequestInit = { cache: "no-store", signal: AbortSignal.timeout(WAIT_MS) };
  const response = await ask(fetcher, url, init);
  const mission: Mission = await response.json().catch(unreachable);
  const folders = (way: Way) => scenesOf(mission, way).map((scene) => `/api/scenes/${scene}`);
  return { name: mission.name, author: mission.author, folders: { out: folders("out"), back: folders("back") } };
}

export async function readNeighbors(missionId: string, fetcher: Fetch): Promise<Neighbor[]> {
  const url = `/api/missions/${encodeURIComponent(missionId)}/neighbors`;
  const init: RequestInit = { cache: "no-store", signal: AbortSignal.timeout(WAIT_MS) };
  const response = await ask(fetcher, url, init);
  return response.json().catch(unreachable);
}

export async function readManifest(folder: string, fetcher: Fetch): Promise<Manifest> {
  const init: RequestInit = { signal: AbortSignal.timeout(WAIT_MS) };
  const response = await ask(fetcher, `${folder}/manifest.json`, init);
  if (!response.headers.get("content-type")?.includes("json")) throw new LoadError("missing");
  return checked(await response.json().catch(unreachable));
}

export function checked(manifest: Manifest): Manifest {
  if (manifest.schema_version !== 1) throw new LoadError("version");
  return manifest;
}

/** `onProgress` reçoit un pourcentage, quand le serveur annonce la taille du fichier. */
export async function readScene(
  url: string,
  fetcher: Fetch,
  onProgress: (percent: number) => void,
): Promise<Uint8Array> {
  const response = await ask(fetcher, url);
  if (!response.body) throw new LoadError("missing");
  const total = Number(response.headers.get("content-length"));
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  const reader = response.body.getReader();
  for (;;) {
    const part = await reader.read().catch(unreachable);
    if (part.done) break;
    parts.push(part.value);
    loaded += part.value.length;
    if (total) onProgress(Math.min(100, Math.round((100 * loaded) / total)));
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
