import assert from "node:assert/strict";
import { test } from "node:test";
import { Quaternion, Vector3 } from "three";
import { type PathPoint, Route } from "../src/route.ts";

const Y = new Vector3(0, 1, 0);
const point = (time: number, x: number, z: number, yaw: number): PathPoint => ({
  time_s: time,
  position: [x, 1.5, z],
  quaternion_xyzw: new Quaternion().setFromAxisAngle(Y, yaw).toArray() as PathPoint["quaternion_xyzw"],
});

test("va du début à la fin et reste dans les limites", () => {
  const route = new Route(Array.from({ length: 41 }, (_, i) => point(i / 4, 0, -i / 10, 0)));
  // Le lissage rogne une dizaine de centimètres à chaque bout.
  assert.ok(route.length > 3.7 && route.length <= 4, `${route.length}`);
  assert.ok(Math.abs(route.at(route.length / 2).position.z + 2) < 0.01);
  assert.deepEqual(route.at(-5), route.at(0));
  assert.deepEqual(route.at(99), route.at(route.length));
});

test("un demi-tour sur place est progressif et passe par le chemin filmé", () => {
  const turn = (i: number) => Math.PI * 0.75 + (i / 20) * Math.PI * 0.5; // franchit 180°
  const route = new Route(Array.from({ length: 21 }, (_, i) => point(i / 4, 0, 0, turn(i))));
  assert.ok(route.length > 0.6);
  let previous = route.at(0).yaw;
  for (let s = 0; s <= route.length; s += route.length / 50) {
    const { yaw } = route.at(s);
    assert.ok(Math.abs(yaw - previous) < 0.1, `saut de ${yaw - previous}`);
    previous = yaw;
  }
});

test("un téléphone penché donne un horizon droit et le même regard", () => {
  const look = new Quaternion().setFromAxisAngle(Y, 0.4);
  const tilted = look.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.2));
  const points = [0, 1].map((t) => ({ ...point(t, t, 0, 0), quaternion_xyzw: tilted.toArray() as PathPoint["quaternion_xyzw"] }));
  const pose = new Route(points).at(0);
  assert.ok(Math.abs(pose.yaw - 0.4) < 1e-6 && Math.abs(pose.pitch) < 1e-6);
});

test("deux points au même endroit ne cassent rien", () => {
  const pose = new Route([point(0, 0, 0, 0), point(1, 0, 0, 0)]).at(0);
  assert.ok(Number.isFinite(pose.position.x) && Number.isFinite(pose.yaw));
});
