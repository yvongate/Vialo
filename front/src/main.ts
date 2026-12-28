import { SparkRenderer as SplatRenderer, SplatMesh } from "@sparkjsdev/spark";
import { MathUtils, PerspectiveCamera, Scene, WebGLRenderer } from "three";
import { FloorArrow } from "./arrow";
import { type PathPoint, Route } from "./route";

/** manifest.json, écrit par le worker (back/worker/src/vialo_worker/contracts.py). */
interface Manifest {
  schema_version: number;
  scene_file: string;
  path: PathPoint[];
  horizontal_fov_deg: number;
  vertical_fov_deg: number;
  anonymized: boolean;
}

const WALK_SPEED = 1.2; // mètres par seconde
const STEP = 1; // mètres parcourus par un clic dans l'image
const SHORT_PRESS_MS = 250;
// La scène n'existe que là où la caméra est passée : on limite l'écart du regard (AD-7).
const MAX_YAW = MathUtils.degToRad(20);
const MAX_PITCH = MathUtils.degToRad(12);
const EXTRA_WIDTH_DEG = 6; // un peu plus large que l'image filmée
const MAX_ZOOM = 0.7; // sur un écran large, on rogne la hauteur jusqu'à 70 %

// Sur un appareil lent, l'image est allégée pendant le mouvement et redevient nette à l'arrêt.
const SLOW_FRAME_S = 1 / 24;
const MIN_QUALITY = 0.2;
const SPLATS_IN_MOTION = 750_000;
const REST_DELAY_S = 0.2;

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = element<HTMLCanvasElement>("view");
const status = element("status");
const slider = element<HTMLInputElement>("progress");
const forward = element<HTMLButtonElement>("forward");
const back = element<HTMLButtonElement>("back");

/** Scène rangée dans la page elle-même par `npm run pack`, pour une visite sans Internet. */
function embedded(id: string): string | undefined {
  return document.getElementById(id)?.textContent?.trim();
}

async function readManifest(folder: string): Promise<Manifest> {
  const packed = embedded("packed-manifest");
  if (packed) return JSON.parse(packed);
  const response = await fetch(`${folder}/manifest.json`);
  const isJson = response.headers.get("content-type")?.includes("json");
  if (!response.ok || !isJson) throw new Error("Cette scène est introuvable.");
  return response.json();
}

async function readScene(url: string): Promise<Uint8Array> {
  const packed = embedded("packed-scene");
  if (packed) return Uint8Array.from(atob(packed), (character) => character.charCodeAt(0));
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error("Cette scène est introuvable.");
  const total = Number(response.headers.get("content-length"));
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  const reader = response.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    parts.push(part.value);
    loaded += part.value.length;
    if (total) status.textContent = `Chargement de la scène : ${Math.round((100 * loaded) / total)} %`;
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

async function start(): Promise<void> {
  const name = new URLSearchParams(location.search).get("scene") ?? "salon";
  const folder = `/${encodeURIComponent(name)}`;
  const manifest = await readManifest(folder);
  if (manifest.schema_version !== 1) throw new Error("Cette scène demande une version plus récente.");
  const route = new Route(manifest.path);

  const renderer = new WebGLRenderer({ canvas, antialias: false });
  const camera = new PerspectiveCamera(manifest.vertical_fov_deg, 1, 0.05, 200);
  const scene = new Scene();
  let dirty = true;
  const splatRenderer = new SplatRenderer({ renderer });
  scene.add(splatRenderer);
  const splats = new SplatMesh({
    fileBytes: await readScene(`${folder}/${manifest.scene_file}`),
    fileName: manifest.scene_file,
    lod: true, // permet d'afficher moins de points pendant le mouvement
  });
  scene.add(splats);
  const arrow = new FloorArrow();
  scene.add(arrow);

  let target = 0; // avancée demandée
  let current = 0; // avancée affichée, qui rejoint doucement la première
  let walking = 0; // -1, 0 ou 1 tant qu'une touche ou un bouton est maintenu
  let yaw = 0;
  let pitch = 0;
  let rest = Infinity; // secondes écoulées depuis le dernier mouvement

  const halfAngle = (degrees: number) => Math.tan(MathUtils.degToRad(degrees / 2));
  const halfHeight = halfAngle(manifest.vertical_fov_deg);
  const halfWidth = halfAngle(manifest.horizontal_fov_deg + EXTRA_WIDTH_DEG);

  const go = (progress: number) => (target = MathUtils.clamp(progress, 0, route.length));

  const resize = () => {
    // L'image garde des bandes noires plutôt que de montrer ce qui n'a pas été filmé.
    camera.aspect = Math.min(innerWidth / innerHeight, halfWidth / (halfHeight * MAX_ZOOM));
    camera.fov = MathUtils.radToDeg(2 * Math.atan(Math.min(halfHeight, halfWidth / camera.aspect)));
    renderer.setSize(Math.round(innerHeight * camera.aspect), innerHeight);
    camera.updateProjectionMatrix();
    dirty = true;
  };
  let shown = 0; // qualité appliquée, de MIN_QUALITY à 1
  const show = (quality: number) => {
    if (quality === shown) return;
    shown = quality;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5) * Math.sqrt(quality));
    splatRenderer.lodSplatCount = quality < 1 ? Math.round(SPLATS_IN_MOTION * quality) : undefined;
    splatRenderer.maxStdDev = quality < 1 ? 2 : Math.sqrt(8);
    dirty = true;
  };
  addEventListener("resize", resize);
  resize();
  show(1);

  const keys: Record<string, number> = { ArrowUp: 1, KeyW: 1, ArrowDown: -1, KeyS: -1 };
  addEventListener("keydown", (event) => {
    if (event.target === slider || !(event.code in keys)) return;
    event.preventDefault();
    walking = keys[event.code];
  });
  addEventListener("keyup", (event) => {
    if (event.code in keys) walking = 0;
  });
  addEventListener("blur", () => (walking = 0));

  for (const [button, direction] of [[forward, 1], [back, -1]] as const) {
    let pressed = 0;
    button.addEventListener("pointerdown", () => {
      walking = direction;
      pressed = performance.now();
    });
    for (const type of ["pointerup", "pointerleave", "pointercancel"] as const) {
      button.addEventListener(type, () => (walking = 0));
    }
    // Appui bref, ou bouton activé au clavier (`detail` vaut 0) : un pas entier.
    button.addEventListener("click", (event) => {
      if (event.detail === 0 || performance.now() - pressed < SHORT_PRESS_MS) go(target + direction * STEP);
    });
  }
  slider.addEventListener("input", () => go(Number(slider.value) * route.length));
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    go(target - Math.sign(event.deltaY) * 0.3);
  }, { passive: false });

  const finger = { x: 0, y: 0, travel: 0 };
  canvas.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary) return;
    canvas.setPointerCapture(event.pointerId);
    Object.assign(finger, { x: event.clientX, y: event.clientY, travel: 0 });
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!canvas.hasPointerCapture(event.pointerId)) return;
    const scale = MathUtils.degToRad(camera.fov) / innerHeight;
    const [dx, dy] = [event.clientX - finger.x, event.clientY - finger.y];
    Object.assign(finger, {
      x: event.clientX,
      y: event.clientY,
      travel: finger.travel + Math.hypot(dx, dy),
    });
    yaw = MathUtils.clamp(yaw + dx * scale, -MAX_YAW, MAX_YAW);
    pitch = MathUtils.clamp(pitch + dy * scale, -MAX_PITCH, MAX_PITCH);
    rest = 0;
    dirty = true;
  });
  canvas.addEventListener("pointerup", (event) => {
    if (event.isPrimary && finger.travel < 10) go(target + STEP);
  });

  // Absent sur iPhone : le bouton reste alors caché.
  const fullscreen = element<HTMLButtonElement>("fullscreen");
  fullscreen.hidden = !document.fullscreenEnabled;
  fullscreen.addEventListener("click", () =>
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(),
  );

  await splats.initialized;
  status.hidden = true;
  element("controls").hidden = false;
  element("private").hidden = manifest.anonymized;

  let quality = 1; // qualité en mouvement, baissée si l'appareil ne suit pas
  let average = 0;
  let before = performance.now();
  renderer.setAnimationLoop((now) => {
    const elapsed = (now - before) / 1000;
    const seconds = Math.min(elapsed, 0.1);
    before = now;
    if (walking) {
      go(target + walking * WALK_SPEED * seconds);
      if (target === 0 || target === route.length) walking = 0;
    }
    const moving = current !== target;
    rest = moving ? 0 : rest + elapsed;
    if (rest < REST_DELAY_S) {
      average += (Math.min(elapsed, 0.5) - average) * 0.2;
      if (average > SLOW_FRAME_S && quality > MIN_QUALITY) {
        quality = Math.max(quality / 2, MIN_QUALITY);
        average = 0;
      }
    }
    show(rest < REST_DELAY_S ? quality : 1);
    if (moving) {
      current = MathUtils.damp(current, target, 8, seconds);
      if (Math.abs(current - target) < 0.001) current = target;
      // En marchant, le regard revient vers l'avant.
      yaw = MathUtils.damp(yaw, 0, 1.5, seconds);
      pitch = MathUtils.damp(pitch, 0, 1.5, seconds);
      slider.value = String(target / route.length);
      dirty = true;
    }
    back.disabled = target === 0;
    forward.disabled = target === route.length;
    // Le moteur affine l'image en plusieurs passes et son signal `onDirty` peut se perdre en route.
    const { dirty: stale, lodDirty, sorting, display, current: latest } = splatRenderer;
    const refining = stale || lodDirty || sorting || display !== latest;
    if (!dirty && !refining) return;
    dirty = false;
    const pose = route.at(current);
    camera.position.copy(pose.position);
    camera.rotation.set(pose.pitch + pitch, pose.yaw + yaw, 0, "YXZ");
    arrow.point(camera, pose, route.at(Math.min(current + STEP, route.length)));
    arrow.visible = current < route.length;
    renderer.render(scene, camera);
  });
}

start().catch((error: unknown) => {
  console.error(error);
  status.textContent = error instanceof Error ? error.message : "La scène n'a pas pu s'ouvrir.";
});
