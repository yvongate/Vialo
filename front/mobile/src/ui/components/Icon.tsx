/** Les icônes, dessinées sur une grille de 24 au trait de 2. */
import { View } from "react-native";

import type { Point } from "../../logic/geometry.ts";
import { size } from "../theme.ts";
import { Strokes } from "./Strokes.tsx";

/** Un arc, en degrés, dans le sens des aiguilles depuis la droite. */
function arc(x: number, y: number, r: number, from: number, to: number): Point[] {
  return Array.from({ length: 9 }, (_, i) => {
    const angle = ((from + ((to - from) * i) / 8) * Math.PI) / 180;
    return [x + r * Math.cos(angle), y + r * Math.sin(angle)] as Point;
  });
}

/** Un méridien : la moitié de la largeur d'un globe. */
const ellipse = (x: number, y: number, rx: number, ry: number): Point[] =>
  circle(x, y, ry).map(([px, py]) => [x + ((px - x) * rx) / ry, py]);

const circle = (x: number, y: number, r: number): Point[] => [
  ...arc(x, y, r, 0, 180),
  ...arc(x, y, r, 180, 360),
];

const waves: Point[][] = [
  arc(12, 19, 14, 225, 315),
  arc(12, 19, 9, 225, 315),
  arc(12, 19, 4, 225, 315),
  [[12, 19], [12.1, 19]],
];

const ICONS = {
  map: [
    [[3, 6], [9, 4], [15, 6], [21, 4], [21, 18], [15, 20], [9, 18], [3, 20], [3, 6]],
    [[9, 4], [9, 18]],
    [[15, 6], [15, 20]],
  ],
  route: [
    circle(6, 19, 2.5),
    circle(18, 5, 2.5),
    [[9, 19], [16, 19], ...arc(16, 15.5, 3.5, 90, -90), [8, 12], ...arc(8, 8.5, 3.5, 90, 270), [15, 5]],
  ],
  user: [circle(12, 8, 4), [[4, 21], ...arc(12, 21, 8, 180, 360), [20, 21]]],
  wifi: waves,
  wifiOff: [...waves, [[3, 3], [21, 21]]],
  video: [
    [[3, 7], [15, 7], [15, 17], [3, 17], [3, 7]],
    [[15, 11], [21, 7], [21, 17], [15, 13]],
  ],
  pin: [
    [...arc(12, 9.5, 7, 160, 380), [12, 21.5], [5.4, 11.9]],
    circle(12, 9.5, 2.5),
  ],
  close: [
    [[6, 6], [18, 18]],
    [[18, 6], [6, 18]],
  ],
  check: [[[5, 12], [10, 17], [19, 7]]],
  chevron: [[[9, 6], [15, 12], [9, 18]]],
  refresh: [arc(12, 12, 8, 20, 320), [[18, 3], [18, 7.5], [13.5, 7.5]]],
  back: [
    [[20, 12], [4, 12]],
    [[10, 6], [4, 12], [10, 18]],
  ],
  eye: [arc(12, 19, 11.4, 218, 322), arc(12, 5, 11.4, 38, 142), circle(12, 12, 3)],
  eyeOff: [arc(12, 19, 11.4, 218, 322), arc(12, 5, 11.4, 38, 142), [[4, 4], [20, 20]]],
  alert: [
    [[12, 4], [22, 20], [2, 20], [12, 4]],
    [[12, 10], [12, 14]],
    [[12, 17], [12.1, 17]],
  ],
  logout: [
    [[14, 4], [5, 4], [5, 20], [14, 20]],
    [[10, 12], [21, 12]],
    [[17, 8], [21, 12], [17, 16]],
  ],
  server: [
    [[4, 4], [20, 4], [20, 10], [4, 10], [4, 4]],
    [[4, 14], [20, 14], [20, 20], [4, 20], [4, 14]],
    [[8, 7], [8.1, 7]],
    [[8, 17], [8.1, 17]],
  ],
  globe: [circle(12, 12, 9), ellipse(12, 12, 4, 9), [[3, 12], [21, 12]]],
  moon: [[...arc(12, 12, 9, 6, 136), ...arc(12, 12, 9, 136, 264), ...arc(18, 6, 7.4, 204, 66)]],
  bell: [
    [[4, 17], [6, 15], ...arc(12, 10, 6, 180, 360), [18, 15], [20, 17], [4, 17]],
    arc(12, 18.5, 2.5, 20, 160),
  ],
  info: [circle(12, 12, 9), [[12, 11], [12, 16.5]], [[12, 7.5], [12.1, 7.5]]],
  sliders: [
    [[4, 8], [13, 8]],
    circle(15.5, 8, 2.5),
    [[18, 8], [20, 8]],
    [[4, 16], [6, 16]],
    circle(8.5, 16, 2.5),
    [[11, 16], [20, 16]],
  ],
  lock: [
    [[5, 11], [19, 11], [19, 20], [5, 20], [5, 11]],
    [[8, 11], ...arc(12, 8, 4, 180, 360), [16, 11]],
  ],
} satisfies Record<string, Point[][]>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, color }: { name: IconName; color: string }) {
  return (
    <View style={{ width: size.icon, height: size.icon }} importantForAccessibility="no-hide-descendants">
      <Strokes lines={ICONS[name]} color={color} thickness={2} />
    </View>
  );
}
