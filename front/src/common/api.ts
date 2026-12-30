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

/** La scène visitée et photographiée : celle du premier morceau de l'aller d'une rue faite. */
export function activeScene(mission: Mission): string | null {
  if (mission.state !== "done") return null;
  const first = mission.captures.find((c) => c.direction === "out" && c.position === 0);
  return first?.scene_id ?? null;
}

export async function fetchMissions(): Promise<Mission[]> {
  const response = await fetch("/api/missions", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`GET /api/missions : ${response.status}`);
  return response.json();
}
