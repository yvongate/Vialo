/** La marche dans la scène : avance, recul et regard limité, sans rien afficher. */
import { MathUtils } from "three";

const WALK_SPEED = 1.2; // mètres par seconde
export const STEP = 1; // mètres parcourus par un appui bref ou un toucher dans l'image
const SHORT_PRESS_MS = 250;
// La scène n'existe que là où la caméra est passée : on limite l'écart du regard (AD-7).
const MAX_YAW = MathUtils.degToRad(20);
const MAX_PITCH = MathUtils.degToRad(12);
const TOUCH_TRAVEL = 10; // pixels : au-delà, le doigt glisse et ne touche pas
const RETURN_RATE = 1.5; // le regard revient vers l'avant en marchant
const FAST_RETURN_RATE = 6; // sur demande, ou de plus loin que la limite
const FULL_TURN = 2 * Math.PI;

export type Direction = 1 | -1;

export class Walker {
  target = 0; // avancée demandée
  current = 0; // avancée affichée, qui rejoint doucement la première
  walking: Direction | 0 = 0; // tant qu'une touche ou un bouton est maintenu
  yaw = 0;
  pitch = 0;
  length: number; // change au demi-tour
  /** Les tours complets filmés, sur l'échelle de `current` : en marchant, on s'y arrête. */
  stops: number[] = [];
  private isJump = false; // on va loin d'un coup, sans s'arrêter en route
  private isFacingForward = false;
  private isAllAround = false;
  /** Depuis que le tour complet est ouvert : où est le regard, et jusqu'où il est allé. */
  private sweep = { at: 0, low: 0, high: 0 };

  constructor(length: number) {
    this.length = length;
  }

  /** Ici, un tour complet a été filmé : le regard peut faire le tour (E07-REQ-04). */
  set allAround(isAllAround: boolean) {
    if (isAllAround === this.isAllAround) return;
    this.isAllAround = isAllAround;
    this.sweep = { at: this.yaw, low: this.yaw, high: this.yaw };
  }

  /** La part du tour déjà parcourue du regard, en radians. */
  get seenAngle(): number {
    return this.sweep.high - this.sweep.low;
  }

  go(progress: number, isJump = false): void {
    this.isJump = isJump;
    this.target = MathUtils.clamp(progress, 0, this.length);
  }

  step(direction: Direction): void {
    this.go(this.target + direction * STEP);
  }

  /** Ramène le regard dans le sens de la rue. */
  faceForward(): void {
    this.isFacingForward = true;
  }

  /** Tourne le regard, en radians. */
  look(yaw: number, pitch: number): void {
    this.isFacingForward = false;
    if (this.isAllAround) {
      // Gardé entre -180° et +180° : il reviendra par le plus court.
      this.yaw = MathUtils.euclideanModulo(this.yaw + yaw + Math.PI, FULL_TURN) - Math.PI;
      const at = this.sweep.at + yaw;
      this.sweep = { at, low: Math.min(this.sweep.low, at), high: Math.max(this.sweep.high, at) };
    } else {
      // Un regard encore en train de revenir n'est pas ramené d'un coup.
      const limit = Math.max(MAX_YAW, Math.abs(this.yaw));
      this.yaw = MathUtils.clamp(this.yaw + yaw, -limit, limit);
    }
    this.pitch = MathUtils.clamp(this.pitch + pitch, -MAX_PITCH, MAX_PITCH);
  }

  /** Une image plus tard ; `true` si le visiteur ou son regard a bougé. */
  advance(seconds: number): boolean {
    if (this.walking) {
      this.go(this.target + this.walking * WALK_SPEED * seconds);
      if (this.target === 0 || this.target === this.length) this.walking = 0;
    }
    const isWalking = this.current !== this.target;
    if (isWalking) this.move(seconds);
    // Un regard parti loin revient tout à fait dès que l'on marche, et toujours hors d'un tour complet.
    if (Math.abs(this.yaw) > MAX_YAW && (isWalking || !this.isAllAround)) this.isFacingForward = true;
    // En marchant, le regard revient vers l'avant.
    if (!isWalking && !this.isFacingForward) return false;
    const rate = this.isFacingForward ? FAST_RETURN_RATE : RETURN_RATE;
    this.yaw = towardZero(this.yaw, rate, seconds);
    this.pitch = towardZero(this.pitch, rate, seconds);
    if (this.yaw === 0 && this.pitch === 0) this.isFacingForward = false;
    return true;
  }

  private move(seconds: number): void {
    let next = MathUtils.damp(this.current, this.target, 8, seconds);
    if (Math.abs(next - this.target) < 0.001) next = this.target;
    const stop = this.isJump ? undefined : this.stops.find((at) => (at - this.current) * (at - next) < 0);
    if (stop !== undefined) {
      next = this.target = stop;
      this.walking = 0;
    }
    this.current = next;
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

function towardZero(angle: number, rate: number, seconds: number): number {
  const next = MathUtils.damp(angle, 0, rate, seconds);
  return Math.abs(next) < 0.001 ? 0 : next;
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
