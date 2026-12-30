import assert from "node:assert/strict";
import { test } from "node:test";
import { MathUtils, Quaternion, Vector3 } from "three";

import { type PathPoint, Route, turnsAlong } from "../src/route.ts";
import { Street } from "../src/visite/street.ts";
import { dragView, Walker } from "../src/visite/walk.ts";

const rad = MathUtils.degToRad;
const Y = new Vector3(0, 1, 0);
const RADIUS = 0.25; // le téléphone, tenu devant soi, pendant un tour

/** Un trajet filmé à quatre images par seconde, comme le worker le publie. */
function film() {
  const points: PathPoint[] = [];
  let [x, z, heading] = [0, 0, 0]; // degrés, vers la gauche ; 0 regarde vers -Z
  const add = (px: number, pz: number, yaw: number) =>
    points.push({
      time_s: points.length / 4,
      position: [px, 1.5, pz],
      quaternion_xyzw: new Quaternion().setFromAxisAngle(Y, rad(yaw)).toArray() as PathPoint["quaternion_xyzw"],
    });
  add(x, z, heading);
  const filming = {
    points,
    walk(metres: number) {
      for (let i = 0; i < Math.round(metres / 0.25); i++) {
        x -= Math.sin(rad(heading)) * 0.25;
        z -= Math.cos(rad(heading)) * 0.25;
        add(x, z, heading);
      }
      return filming;
    },
    /** Sur place, à 45° par seconde ; le téléphone décrit un arc autour de la personne. */
    turn(degrees: number, radius = RADIUS) {
      const centre = [x + Math.sin(rad(heading)) * radius, z + Math.cos(rad(heading)) * radius];
      const [from, steps] = [heading, Math.round(Math.abs(degrees) / 11.25)];
      for (let i = 1; i <= steps; i++) {
        heading = from + (degrees * i) / steps;
        x = centre[0] - Math.sin(rad(heading)) * radius;
        z = centre[1] - Math.cos(rad(heading)) * radius;
        add(x, z, heading);
      }
      return filming;
    },
  };
  return filming;
}

/** La direction la plus éloignée de `yaw` sur toute la marche, en degrés. */
function widest(route: Route, yaw = 0): number {
  let most = 0;
  for (let s = 0; s <= route.length; s += 0.02) {
    most = Math.max(most, Math.abs(MathUtils.radToDeg(route.at(s).yaw - yaw)));
  }
  return most;
}

test("un tour complet au milieu de la marche : un endroit, à sa place, sans faire tourner l'image", () => {
  const route = new Route(film().walk(5).turn(360).walk(5).points);
  assert.equal(route.turns.length, 1);
  assert.ok(Math.abs(route.turns[0] - 5) < 0.5, `${route.turns[0]}`);
  // La marche de 10 m, sans les trois mètres qu'un tour comptait.
  assert.ok(route.length > 9.5 && route.length < 10.5, `${route.length}`);
  assert.ok(widest(route) < 10, `${widest(route)}`);
  // Arrêté sur le tour, on regarde droit dans la rue.
  const stopped = MathUtils.radToDeg(route.at(route.turns[0]).yaw);
  assert.ok(Math.abs(stopped) < 1, `${stopped}`);
});

test("un tour vers la droite, ou de 340°, compte aussi", () => {
  for (const degrees of [-360, 340]) {
    const route = new Route(film().walk(4).turn(degrees).turn(360 - Math.abs(degrees), 0).walk(4).points);
    assert.equal(route.turns.length, 1, `${degrees}`);
    assert.ok(widest(route) < 25, `${degrees} : ${widest(route)}`);
  }
});

test("au départ et à l'arrivée, le sens est celui de la marche", () => {
  const route = new Route(film().turn(360).walk(6).turn(360).points);
  assert.equal(route.turns.length, 2);
  assert.equal(route.turns[0], 0);
  assert.equal(route.turns[1], route.length);
  assert.ok(widest(route) < 10, `${widest(route)}`);

  // Une seconde immobile et deux pas avant de tourner : l'endroit reste le départ.
  assert.equal(new Route(film().walk(0.25).turn(360).walk(6).points).turns[0], 0);

  // Commencé de côté : tour et quart, puis la marche. Au départ, on regarde déjà la rue.
  const sideways = new Route(film().turn(450).walk(6).points);
  assert.deepEqual(sideways.turns, [0]);
  assert.ok(widest(sideways, rad(450 - 360)) < 10, `${widest(sideways, rad(90))}`);
});

test("un virage de 90°, un demi-tour, un grand rond : aucun endroit, et le trajet reste le même", () => {
  const bend = new Route(film().walk(3).turn(90).walk(3).points);
  const back = new Route(film().walk(3).turn(90).walk(1).turn(180).walk(3).points);
  const aside = new Route(film().walk(3).turn(170).turn(-170).turn(-150).turn(150).walk(3).points);
  // 360° en marchant sur un cercle de 4 m de rayon.
  const circle = film();
  for (let i = 0; i < 100; i++) circle.walk(0.25).turn(3.6, 0);
  for (const route of [bend, back, aside, new Route(circle.points)]) assert.deepEqual(route.turns, []);
  assert.ok(widest(bend) > 85); // l'image tourne toujours avec la rue
});

test("les endroits d'une rue en plusieurs morceaux se suivent", () => {
  const first = new Route(film().walk(6).points);
  const second = new Route(film().walk(3).turn(360).walk(3).points);
  const [only, ...others] = turnsAlong([first, second]);
  assert.equal(others.length, 0);
  assert.ok(Math.abs(only - (first.length + second.turns[0])) < 1e-9);
});

/** Avance image par image jusqu'à l'arrêt. */
function settle(walker: Walker): void {
  for (let i = 0; i < 600 && walker.advance(1 / 60); i++);
}
const degrees = (angle: number) => Math.round(MathUtils.radToDeg(angle));

test("en marchant, on s'arrête sur le tour complet, puis l'on repart", () => {
  const walker = new Walker(20);
  walker.stops = [5];
  walker.current = walker.target = 4.6;
  walker.walking = 1;
  for (let i = 0; i < 120; i++) walker.advance(1 / 60);
  // La marche maintenue est coupée à l'arrivée.
  assert.deepEqual([walker.current, walker.target, walker.walking], [5, 5, 0]);
  walker.step(1);
  settle(walker);
  assert.equal(walker.current, 6);
  walker.go(2, true); // le trait : on traverse sans s'arrêter
  settle(walker);
  assert.equal(walker.current, 2);
  walker.go(12, true);
  settle(walker);
  assert.equal(walker.current, 12);
});

test("sur un tour complet le regard fait 360°, et revient dans le sens de la rue en partant", () => {
  const walker = new Walker(20);
  walker.look(rad(90), 0);
  assert.equal(degrees(walker.yaw), 20); // ailleurs
  walker.faceForward();
  settle(walker);
  assert.equal(walker.yaw, 0);

  walker.allAround = true;
  walker.look(rad(170), rad(40));
  assert.deepEqual([degrees(walker.yaw), degrees(walker.pitch)], [170, 12]);
  walker.look(rad(40), 0);
  assert.equal(degrees(walker.yaw), -150); // il continue de l'autre côté
  assert.equal(degrees(walker.seenAngle), 210);
  assert.equal(walker.advance(1 / 60), false); // immobile, le regard reste où il est
  assert.equal(degrees(walker.yaw), -150);

  walker.step(1);
  settle(walker);
  walker.allAround = false;
  assert.equal(walker.yaw, 0); // tout à fait de retour après un pas
  assert.equal(walker.seenAngle, 0);
});

test("loin d'un tour complet, un regard resté derrière revient même sans marcher", () => {
  const walker = new Walker(20);
  walker.allAround = true;
  walker.look(rad(180), 0);
  walker.allAround = false;
  walker.look(rad(-5), 0); // le doigt ne le ramène pas d'un coup à 20°
  assert.ok(Math.abs(degrees(walker.yaw)) > 150);
  settle(walker);
  assert.equal(walker.yaw, 0);
});

test("le glissement du doigt tourne tout autour à l'endroit du tour", () => {
  const view = new (class extends EventTarget {
    setPointerCapture() {}
    hasPointerCapture = () => true;
  })();
  const walker = new Walker(20);
  walker.allAround = true;
  dragView(view, walker, () => rad(1), () => {});
  const finger = (type: string, clientX: number) =>
    view.dispatchEvent(Object.assign(new Event(type), { isPrimary: true, pointerId: 1, clientX, clientY: 0 }));
  finger("pointerdown", 0);
  finger("pointermove", 100);
  finger("pointermove", 200);
  finger("pointerup", 200);
  assert.equal(degrees(walker.yaw), -160);
  assert.equal(walker.target, 0); // glisser n'avance pas
});

test("la rue dit où l'on peut regarder tout autour, dans les deux sens", async () => {
  const street = new Street(
    { out: [10], back: [10] },
    "aller",
    async () => "retour",
    () => {},
    "out",
    { out: [0, 6], back: [3] },
  );
  const at = (metres: number) => {
    street.walker.current = street.walker.target = metres;
    return street.isAtTurn;
  };
  assert.deepEqual([0, 0.4, 1, 5.4, 5.6, 6, 6.6].map(at), [true, true, false, false, true, true, false]);
  at(7); // 30 % du trajet : 70 % du retour
  await street.turnAround();
  assert.deepEqual([0, 3, 6].map(at), [false, true, false]);
  assert.deepEqual(street.walker.stops, [3]);
});
