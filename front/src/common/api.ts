/** Les réponses de l'API utiles aux pages (docs/contract.yaml). */

export interface Capture {
  id: string;
  direction: "out" | "back";
  position: number;
  task_state: "queued" | "running" | "succeeded" | "rejected" | "failed" | null;
  scene_id: string | null;
}

export interface Mission {
  id: string;
  name: string;
  /** GeoJSON : points [longitude, latitude], de A à B. */
  line: { type: "LineString"; coordinates: [number, number][] };
  length_m: number;
  state: "free" | "reserved" | "computing" | "done";
  last_rejection: { code: string; message: string } | null;
  captures: Capture[];
}

/** `out` : l'aller, de A à B ; `back` : le retour, de B à A. */
export type Way = Capture["direction"];

/** Les scènes d'un sens d'une rue faite, dans l'ordre de la marche ; aucune s'il en manque une. */
export function scenesOf(mission: Mission, way: Way): string[] {
  if (mission.state !== "done") return [];
  const pieces = mission.captures
    .filter((c) => c.direction === way)
    .sort((a, b) => a.position - b.position);
  const isWhole = pieces.every((piece, i) => piece.position === i && piece.scene_id);
  return isWhole ? pieces.map((piece) => piece.scene_id!) : [];
}

/** La scène photographiée et qui dit qu'une rue se visite : la première de l'aller. */
export const activeScene = (mission: Mission): string | null => scenesOf(mission, "out")[0] ?? null;

export async function fetchMissions(): Promise<Mission[]> {
  const response = await fetch("/api/missions", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`GET /api/missions : ${response.status}`);
  return response.json();
}
