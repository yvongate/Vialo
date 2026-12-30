import { Quaternion, Vector3 } from "three";
import { findTurns } from "./turns.ts";

/** Caméra dans le repère publié par le worker : Y vers le haut, regard vers -Z. */
export interface PathPoint {
  time_s: number;
  position: [number, number, number];
  quaternion_xyzw: [number, number, number, number];
}

export interface Pose {
  position: Vector3;
  yaw: number;
  pitch: number;
}

/** Tourner sur place compte comme avancer : sinon, un demi-tour serait instantané. */
const METRES_PER_RADIAN = 0.5;
/** Lissage des tremblements de la main, en secondes de vidéo. */
const SMOOTHING_S = 0.35;
/** Moins de marche que cela avant ou après un tour : il est au bout du trajet. */
const AT_END_M = 0.5;

/** Trajet filmé, parcouru par une avancée en mètres de 0 à `length`. Un tour complet sur soi n'y
 * prend pas de place : on le traverse dans le sens de la rue, et `turns` dit où regarder autour. */
export class Route {
  readonly length: number;
  readonly turns: number[];
  private readonly poses: Pose[];
  private readonly marks: number[] = [0];

  constructor(points: PathPoint[]) {
    const raw = points.map(toPose);
    for (let i = 1; i < raw.length; i++) {
      // L'angle ne doit pas sauter de +180° à -180°.
      raw[i].yaw -= Math.round((raw[i].yaw - raw[i - 1].yaw) / (2 * Math.PI)) * 2 * Math.PI;
    }
    const { poses, turns } = keepHeading(
      points,
      raw,
      points.map((point) => smooth(points, raw, point.time_s)),
    );
    this.poses = poses;
    for (let i = 1; i < this.poses.length; i++) {
      const [a, b] = [this.poses[i - 1], this.poses[i]];
      const turn = Math.hypot(b.yaw - a.yaw, b.pitch - a.pitch);
      this.marks.push(
        this.marks[i - 1] + a.position.distanceTo(b.position) + METRES_PER_RADIAN * turn,
      );
    }
    this.length = this.marks[this.marks.length - 1];
    this.turns = turns.map(([from, to]) => {
      // Au bout du trajet, l'endroit est le bout lui-même : on y est dès l'ouverture.
      if (this.marks[from] < AT_END_M) return 0;
      if (this.length - this.marks[to] < AT_END_M) return this.length;
      return (this.marks[from] + this.marks[to]) / 2;
    });
  }

  at(progress: number): Pose {
    const last = this.poses.length - 1;
    let i = this.marks.findIndex((mark) => mark > progress);
    if (i === -1) i = last;
    i = Math.max(i, 1);
    const [a, b] = [this.poses[i - 1], this.poses[i]];
    const span = this.marks[i] - this.marks[i - 1];
    const t = span > 0 ? Math.min(Math.max((progress - this.marks[i - 1]) / span, 0), 1) : 1;
    return {
      position: a.position.clone().lerp(b.position, t),
      yaw: a.yaw + (b.yaw - a.yaw) * t,
      pitch: a.pitch + (b.pitch - a.pitch) * t,
    };
  }
}

/** Les tours complets d'une rue en plusieurs morceaux, placés le long de toute la rue. */
export function turnsAlong(routes: Route[]): number[] {
  let start = 0;
  return routes.flatMap((route) => {
    const turns = route.turns.map((turn) => start + turn);
    start += route.length;
    return turns;
  });
}

/** Remplace chaque tour complet par ses deux bouts, tournés dans le sens de la rue. `turns` : les
 * rangs de ces bouts parmi les poses gardées. */
function keepHeading(points: PathPoint[], raw: Pose[], smoothed: Pose[]) {
  const metres = [0];
  for (let i = 1; i < smoothed.length; i++) {
    metres.push(metres[i - 1] + smoothed[i].position.distanceTo(smoothed[i - 1].position));
  }
  const found = findTurns(
    points.map((point, i) => ({
      time_s: point.time_s,
      metres: metres[i],
      yaw: raw[i].yaw,
      smoothedYaw: smoothed[i].yaw,
    })),
  );

  const poses: Pose[] = [];
  const turns: [number, number][] = [];
  let next = 0; // premier point pas encore repris
  let dropped = 0; // tours entiers à retirer de la direction, pour la suite du trajet
  const keep = (i: number, yaw = smoothed[i].yaw) => poses.push({ ...smoothed[i], yaw: yaw - dropped }) - 1;
  const face = (yaw: number, begin: number, end?: number) => {
    for (const pose of poses.slice(begin, end)) pose.yaw = yaw;
  };
  let arrival: number | null = null; // rang du tour fait à l'arrivée
  for (const [start, end] of found) {
    while (next < start) keep(next++);
    // Aux deux bouts, la direction brute : le lissage y déborde encore du tour.
    const from = keep(start, raw[start].yaw);
    dropped += Math.round((raw[end].yaw - raw[start].yaw) / (2 * Math.PI)) * 2 * Math.PI;
    const to = keep(end, raw[end].yaw);
    next = end + 1;
    turns.push([from, to]);
    // Au bout du trajet, le sens de la rue est celui du côté où l'on marche.
    if (metres[start] < AT_END_M) face(poses[to].yaw, 0, to);
    else if (metres[metres.length - 1] - metres[end] < AT_END_M) arrival = from;
  }
  while (next < smoothed.length) keep(next++);
  if (arrival !== null) face(poses[arrival].yaw, arrival);
  return { poses, turns };
}

/** Garde la direction du regard et remet l'horizon droit. */
function toPose(point: PathPoint): Pose {
  const look = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...point.quaternion_xyzw));
  return {
    position: new Vector3(...point.position),
    yaw: Math.atan2(-look.x, -look.z),
    pitch: Math.asin(Math.min(Math.max(look.y, -1), 1)),
  };
}

function smooth(points: PathPoint[], raw: Pose[], time: number): Pose {
  const mean: Pose = { position: new Vector3(), yaw: 0, pitch: 0 };
  let total = 0;
  points.forEach((point, i) => {
    const weight = Math.exp(-0.5 * ((point.time_s - time) / SMOOTHING_S) ** 2);
    mean.position.addScaledVector(raw[i].position, weight);
    mean.yaw += raw[i].yaw * weight;
    mean.pitch += raw[i].pitch * weight;
    total += weight;
  });
  mean.position.divideScalar(total);
  mean.yaw /= total;
  mean.pitch /= total;
  return mean;
}
