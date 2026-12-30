/** La marche dans la scène : avance, recul et regard limité, sans rien afficher. */
import { MathUtils } from "three";

const WALK_SPEED = 1.2; // mètres par seconde
export const STEP = 1; // mètres parcourus par un appui bref ou un toucher dans l'image
const SHORT_PRESS_MS = 250;
// La scène n'existe que là où la caméra est passée : on limite l'écart du regard (AD-7).
const MAX_YAW = MathUtils.degToRad(20);
const MAX_PITCH = MathUtils.degToRad(12);
const TOUCH_TRAVEL = 10; // pixels : au-delà, le doigt glisse et ne touche pas

export type Direction = 1 | -1;

export class Walker {
  target = 0; // avancée demandée
  current = 0; // avancée affichée, qui rejoint doucement la première
  walking: Direction | 0 = 0; // tant qu'une touche ou un bouton est maintenu
  yaw = 0;
  pitch = 0;
  length: number; // change au demi-tour

  constructor(length: number) {
    this.length = length;
  }

  go(progress: number): void {
    this.target = MathUtils.clamp(progress, 0, this.length);
  }

  step(direction: Direction): void {
    this.go(this.target + direction * STEP);
  }

  /** Tourne le regard, en radians. */
  look(yaw: number, pitch: number): void {
    this.yaw = MathUtils.clamp(this.yaw + yaw, -MAX_YAW, MAX_YAW);
    this.pitch = MathUtils.clamp(this.pitch + pitch, -MAX_PITCH, MAX_PITCH);
  }

  /** Une image plus tard ; `true` si le visiteur a bougé. */
  advance(seconds: number): boolean {
    if (this.walking) {
      this.go(this.target + this.walking * WALK_SPEED * seconds);
      if (this.target === 0 || this.target === this.length) this.walking = 0;
    }
    if (this.current === this.target) return false;
    this.current = MathUtils.damp(this.current, this.target, 8, seconds);
    if (Math.abs(this.current - this.target) < 0.001) this.current = this.target;
    // En marchant, le regard revient vers l'avant.
    this.yaw = MathUtils.damp(this.yaw, 0, 1.5, seconds);
    this.pitch = MathUtils.damp(this.pitch, 0, 1.5, seconds);
    return true;
  }
}

/** Maintenu, le bouton fait marcher ; un appui bref, ou le clavier, fait un pas. */
export function holdButton(
  button: EventTarget,
  direction: Direction,
  walker: Walker,
  now: () => number = () => performance.now(),
): void {
  let pressed = 0;
  button.addEventListener("pointerdown", () => {
    walker.walking = direction;
    pressed = now();
  });
  for (const type of ["pointerup", "pointerleave", "pointercancel"]) {
    button.addEventListener(type, () => (walker.walking = 0));
  }
  button.addEventListener("click", (event) => {
    // `detail` vaut 0 quand le bouton est activé au clavier.
    if ((event as MouseEvent).detail === 0 || now() - pressed < SHORT_PRESS_MS) walker.step(direction);
  });
}

/** L'image, réduite à ce qui sert ici. */
export interface Surface extends EventTarget {
  setPointerCapture(pointerId: number): void;
  hasPointerCapture(pointerId: number): boolean;
}

/** Glisser tourne le regard ; toucher sans glisser avance d'un pas. */
export function dragView(
  view: Surface,
  walker: Walker,
  radiansPerPixel: () => number,
  onLook: () => void,
): void {
  const finger = { x: 0, y: 0, travel: 0 };
  view.addEventListener("pointerdown", (event) => {
    const { isPrimary, pointerId, clientX, clientY } = event as PointerEvent;
    if (!isPrimary) return;
    view.setPointerCapture(pointerId);
    Object.assign(finger, { x: clientX, y: clientY, travel: 0 });
  });
  view.addEventListener("pointermove", (event) => {
    const { pointerId, clientX, clientY } = event as PointerEvent;
    if (!view.hasPointerCapture(pointerId)) return;
    const [dx, dy] = [clientX - finger.x, clientY - finger.y];
    Object.assign(finger, { x: clientX, y: clientY, travel: finger.travel + Math.hypot(dx, dy) });
    walker.look(dx * radiansPerPixel(), dy * radiansPerPixel());
    onLook();
  });
  view.addEventListener("pointerup", (event) => {
    if ((event as PointerEvent).isPrimary && finger.travel < TOUCH_TRAVEL) walker.step(1);
  });
}
