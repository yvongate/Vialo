import { Quaternion, Vector3 } from "three";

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

/** Trajet filmé, parcouru par une avancée en mètres de 0 à `length`. */
export class Route {
  readonly length: number;
  private readonly poses: Pose[];
  private readonly marks: number[] = [0];

  constructor(points: PathPoint[]) {
    const raw = points.map(toPose);
    for (let i = 1; i < raw.length; i++) {
      // L'angle ne doit pas sauter de +180° à -180°.
      raw[i].yaw -= Math.round((raw[i].yaw - raw[i - 1].yaw) / (2 * Math.PI)) * 2 * Math.PI;
    }
    this.poses = points.map((point) => smooth(points, raw, point.time_s));
    for (let i = 1; i < this.poses.length; i++) {
      const [a, b] = [this.poses[i - 1], this.poses[i]];
      const turn = Math.hypot(b.yaw - a.yaw, b.pitch - a.pitch);
      this.marks.push(
        this.marks[i - 1] + a.position.distanceTo(b.position) + METRES_PER_RADIAN * turn,
      );
    }
    this.length = this.marks[this.marks.length - 1];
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
