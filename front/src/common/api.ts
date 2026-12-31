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
  /** Le pseudo de la personne qui a filmé la rue ; `null` : pas encore filmée, ou sans compte. */
  author: string | null;
  last_rejection: { code: string; message: string } | null;
  captures: Capture[];
}

/** Un bout de rue : A, le départ de l'aller, ou B. */
export type End = "A" | "B";

/** Une rue faite qui touche un bout de la rue demandée (E07-REQ-03). */
export interface Neighbor {
  mission_id: string;
  name: string;
  /** Le bout partagé de la rue demandée, puis le même point vu de la voisine. */
  end: End;
  neighbor_end: End;
  /** Où elle part pour qui arrive à ce bout : 0 tout droit, positif à droite. */
  turn_deg: number;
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
