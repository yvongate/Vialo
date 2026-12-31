import {
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  type PerspectiveCamera,
  Shape,
  ShapeGeometry,
  Vector3,
} from "three";
import type { Pose } from "./route";

export const LOWER_VIEW = 0.62; // hauteur de la flèche dans l'image : 0 au centre, 1 tout en bas

/** Flèche posée au sol, qui montre où mène le prochain pas. Le sol est à Y = 0. */
export class FloorArrow extends Mesh {
  constructor() {
    const fill = new ShapeGeometry(chevron(0));
    super(fill, material(0xffffff, 0.92));
    const edge = new Mesh(new ShapeGeometry(chevron(0.035)), material(0x000000, 0.45));
    edge.renderOrder = 1;
    this.renderOrder = 2;
    this.add(edge);
    this.rotation.order = "YXZ";
  }

  /** `lower` : hauteur dans l'image, plus haute quand des commandes en couvrent le bas. */
  point(camera: PerspectiveCamera, from: Pose, to: Pose, lower = LOWER_VIEW): void {
    const step = new Vector3().subVectors(to.position, from.position).setY(0);
    // Sur place, la flèche montre le côté vers lequel on tourne.
    const wanted = step.length() > 0.3 ? Math.atan2(-step.x, -step.z) : to.yaw;
    const view = camera.rotation.y;
    const half = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
    let side = Math.atan2(Math.sin(wanted - view), Math.cos(wanted - view));
    this.rotation.set(-Math.PI / 2, view + side, 0);
    side = Math.min(Math.max(side, -half * 0.6), half * 0.6); // toujours visible dans l'image

    const down = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * lower) - camera.rotation.x;
    const distance = camera.position.y / Math.tan(Math.max(down, 0.2));
    this.position.set(
      camera.position.x - Math.sin(view + side) * distance,
      0,
      camera.position.z - Math.cos(view + side) * distance,
    );
    this.scale.setScalar(distance * 0.2);
  }
}

function chevron(margin: number): Shape {
  const [w, h, t] = [0.5 + margin * 2, 0.32 + margin, 0.24 + margin * 2];
  return new Shape()
    .moveTo(0, h)
    .lineTo(w, -h + margin)
    .lineTo(w, -h + margin - t)
    .lineTo(0, h - t - margin * 2)
    .lineTo(-w, -h + margin - t)
    .lineTo(-w, -h + margin)
    .closePath();
}

function material(color: number, opacity: number): MeshBasicMaterial {
  return new MeshBasicMaterial({ color, opacity, transparent: true, depthTest: false, side: DoubleSide });
}
