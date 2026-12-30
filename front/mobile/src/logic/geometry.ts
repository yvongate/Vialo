/** Le dessin des traits sans bibliothèque : des segments droits à bouts ronds. */
import type { Line } from "./types.ts";

export type Point = [number, number];

export interface Segment {
  left: number;
  top: number;
  width: number;
  height: number;
  /** En degrés, autour du centre. */
  angle: number;
}

const length = ([x1, y1]: Point, [x2, y2]: Point) => Math.hypot(x2 - x1, y2 - y1);

/** Un rectangle arrondi par tronçon : les bouts ronds se recouvrent aux coudes. */
export function segments(points: Point[], thickness: number): Segment[] {
  return points.slice(1).map((end, i) => {
    const start = points[i];
    const width = length(start, end) + thickness;
    return {
      left: (start[0] + end[0]) / 2 - width / 2,
      top: (start[1] + end[1]) / 2 - thickness / 2,
      width,
      height: thickness,
      angle: (Math.atan2(end[1] - start[1], end[0] - start[0]) * 180) / Math.PI,
    };
  });
}

/** Les tirets d'un tracé en pointillé, qui suivent les coudes. */
export function dashes(points: Point[], on: number, off: number): Point[][] {
  const result: Point[][] = [];
  let dash: Point[] = points.length ? [points[0]] : [];
  let drawing = true;
  let left = on;
  for (let i = 1; i < points.length; i++) {
    let start = points[i - 1];
    const end = points[i];
    while (length(start, end) > left) {
      const t = left / length(start, end);
      start = [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t];
      if (drawing) result.push([...dash, start]);
      dash = [start];
      drawing = !drawing;
      left = drawing ? on : off;
    }
    left -= length(start, end);
    dash.push(end);
  }
  if (drawing && dash.length > 1) result.push(dash);
  return result;
}

/** Le tracé d'une rue dans une boîte, sans le déformer, le nord en haut. */
export function fitLine(line: Line, width: number, height: number, padding: number): Point[] {
  if (line.length === 0) return [];
  const flat = Math.cos((line[0][1] * Math.PI) / 180);
  const projected: Point[] = line.map(([lon, lat]) => [lon * flat, -lat]);
  const xs = projected.map(([x]) => x);
  const ys = projected.map(([, y]) => y);
  const [minX, minY] = [Math.min(...xs), Math.min(...ys)];
  const [spanX, spanY] = [Math.max(...xs) - minX, Math.max(...ys) - minY];
  const scale = Math.min(
    spanX ? (width - 2 * padding) / spanX : Infinity,
    spanY ? (height - 2 * padding) / spanY : Infinity,
  );
  const unit = Number.isFinite(scale) ? scale : 0;
  return projected.map(([x, y]) => [
    width / 2 + (x - minX - spanX / 2) * unit,
    height / 2 + (y - minY - spanY / 2) * unit,
  ]);
}

/** Coupe un trait à une part de sa longueur ; `gap` laisse une brèche avant la suite. */
export function splitLine(points: Point[], fraction: number, gap = 0): [Point[], Point[]] {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const at = (distance: number): [Point, number] => {
    let done = 0;
    for (let i = 0; i < lengths.length; i++) {
      if (done + lengths[i] >= distance && lengths[i] > 0) {
        const share = (distance - done) / lengths[i];
        const [a, b] = [points[i], points[i + 1]];
        return [[a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share], i];
      }
      done += lengths[i];
    }
    return [points[points.length - 1], lengths.length - 1];
  };
  const reached = total * Math.min(1, Math.max(0, fraction));
  if (points.length < 2 || reached <= 0) return [[], points];
  if (reached >= total) return [points, []];
  const [end, last] = at(reached);
  const [start, first] = at(Math.min(total, reached + gap));
  return [
    [...points.slice(0, last + 1), end],
    [start, ...points.slice(first + 1)],
  ];
}
