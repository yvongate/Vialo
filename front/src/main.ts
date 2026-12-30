import { SparkRenderer as SplatRenderer, SplatMesh } from "@sparkjsdev/spark";
import { MathUtils, PerspectiveCamera, Scene, WebGLRenderer } from "three";
import { FloorArrow, LOWER_VIEW } from "./arrow";
import { cameFromMap, mapUrl, sourceOf } from "./common/pages.ts";
import { applyPreferences } from "./common/preferences.ts";
import { TEXTS } from "./common/texts.ts";
import { Route } from "./route";
import { checked, failureOf, LoadError, readManifest, readScene, readStreet } from "./visite/load.ts";
import { Screen } from "./visite/screen.ts";
import { dragView, holdButton, STEP, Walker } from "./visite/walk.ts";

const EXTRA_WIDTH_DEG = 6; // un peu plus large que l'image filmée
const MAX_ZOOM = 0.7; // sur un écran large, on rogne la hauteur jusqu'à 70 %
const ARROW_ROOM = 64; // pixels laissés sous la flèche, au-dessus des commandes

// Sur un appareil lent, l'image est allégée pendant le mouvement et redevient nette à l'arrêt.
const SLOW_FRAME_S = 1 / 24;
const MIN_QUALITY = 0.2;
const SPLATS_IN_MOTION = 750_000;
const REST_DELAY_S = 0.2;

const canvas = document.getElementById("view") as HTMLCanvasElement;

/** Scène rangée dans la page elle-même par `npm run pack`, pour une visite sans Internet. */
function embedded(id: string): string | undefined {
  return document.getElementById(id)?.textContent?.trim();
}

const lang = applyPreferences();
const texts = TEXTS[lang];
canvas.setAttribute("aria-label", texts.scene3d);

const source = sourceOf(location.pathname, location.search);
const missionId = source.kind === "mission" ? source.id : null;

function toMap(): void {
  if (cameFromMap(document.referrer, location.origin) && history.length > 1) history.back();
  else location.assign(mapUrl(missionId, location.search));
}

const screen = Screen(document.getElementById("ui")!, {
  texts,
  onMap: embedded("packed-manifest") ? null : toMap,
  onRetry: () => location.reload(),
  canFullscreen: document.fullscreenEnabled && !("ReactNativeWebView" in window),
});

/** Où sont les fichiers de la scène : dans l'API, ou dans un dossier de ce PC. */
async function findFolder(): Promise<string> {
  if (source.kind === "folder") return `/${encodeURIComponent(source.name)}`;
  const street = await readStreet(source.id, fetch.bind(window));
  screen.setStreet(street.name);
  document.title = `Vialo : ${street.name}`;
  if (!street.folder) throw new LoadError("missing");
  return street.folder;
}

async function start(): Promise<void> {
  const packed = embedded("packed-manifest");
  const folder = packed ? "" : await findFolder();
  const manifest = packed ? checked(JSON.parse(packed)) : await readManifest(folder, fetch.bind(window));
  const route = new Route(manifest.path);

  const renderer = new WebGLRenderer({ canvas, antialias: false });
  const camera = new PerspectiveCamera(manifest.vertical_fov_deg, 1, 0.05, 200);
  const scene = new Scene();
  let dirty = true;
  const splatRenderer = new SplatRenderer({ renderer });
  scene.add(splatRenderer);
  const packedScene = embedded("packed-scene");
  const splats = new SplatMesh({
    fileBytes: packedScene
      ? Uint8Array.from(atob(packedScene), (character) => character.charCodeAt(0))
      : await readScene(`${folder}/${manifest.scene_file}`, fetch.bind(window), screen.setLoading),
    fileName: manifest.scene_file,
    lod: true, // permet d'afficher moins de points pendant le mouvement
  });
  scene.add(splats);
  const arrow = new FloorArrow();
  scene.add(arrow);

  const walker = new Walker(route.length);
  let rest = Infinity; // secondes écoulées depuis le dernier mouvement
  let lower = LOWER_VIEW; // hauteur de la flèche dans l'image

  const halfAngle = (degrees: number) => Math.tan(MathUtils.degToRad(degrees / 2));
  const halfHeight = halfAngle(manifest.vertical_fov_deg);
  const halfWidth = halfAngle(manifest.horizontal_fov_deg + EXTRA_WIDTH_DEG);

  const resize = () => {
    // L'image garde des bandes noires plutôt que de montrer ce qui n'a pas été filmé.
    camera.aspect = Math.min(innerWidth / innerHeight, halfWidth / (halfHeight * MAX_ZOOM));
    camera.fov = MathUtils.radToDeg(2 * Math.atan(Math.min(halfHeight, halfWidth / camera.aspect)));
    renderer.setSize(Math.round(innerHeight * camera.aspect), innerHeight);
    camera.updateProjectionMatrix();
    const hidden = screen.panelHeight() + ARROW_ROOM;
    lower = MathUtils.clamp(1 - (2 * hidden) / innerHeight, 0.2, LOWER_VIEW);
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

  const keys: Record<string, 1 | -1> = { ArrowUp: 1, KeyW: 1, ArrowDown: -1, KeyS: -1 };
  addEventListener("keydown", (event) => {
    if (event.target === screen.slider || !(event.code in keys)) return;
    event.preventDefault();
    walker.walking = keys[event.code];
  });
  addEventListener("keyup", (event) => {
    if (event.code in keys) walker.walking = 0;
  });
  addEventListener("blur", () => (walker.walking = 0));

  holdButton(screen.forward, 1, walker);
  holdButton(screen.backward, -1, walker);
  screen.slider.addEventListener("input", () => walker.go(Number(screen.slider.value) * route.length));
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    walker.go(walker.target - Math.sign(event.deltaY) * 0.3);
  }, { passive: false });
  dragView(canvas, walker, () => MathUtils.degToRad(camera.fov) / innerHeight, () => {
    rest = 0;
    dirty = true;
  });

  screen.fullscreen.addEventListener("click", () =>
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(),
  );

  await splats.initialized;
  screen.showVisit(!manifest.anonymized);
  resize(); // les commandes sont là : la flèche passe au-dessus

  let quality = 1; // qualité en mouvement, baissée si l'appareil ne suit pas
  let average = 0;
  let before = performance.now();
  renderer.setAnimationLoop((now) => {
    const elapsed = (now - before) / 1000;
    const seconds = Math.min(elapsed, 0.1);
    before = now;
    const moving = walker.advance(seconds);
    rest = moving ? 0 : rest + elapsed;
    if (rest < REST_DELAY_S) {
      average += (Math.min(elapsed, 0.5) - average) * 0.2;
      if (average > SLOW_FRAME_S && quality > MIN_QUALITY) {
        quality = Math.max(quality / 2, MIN_QUALITY);
        average = 0;
      }
    }
    show(rest < REST_DELAY_S ? quality : 1);
    if (moving) dirty = true;
    screen.setWalk(route.length ? walker.target / route.length : 0);
    // Le moteur affine l'image en plusieurs passes et son signal `onDirty` peut se perdre en route.
    const { dirty: stale, lodDirty, sorting, display, current: latest } = splatRenderer;
    const refining = stale || lodDirty || sorting || display !== latest;
    if (!dirty && !refining) return;
    dirty = false;
    const pose = route.at(walker.current);
    camera.position.copy(pose.position);
    camera.rotation.set(pose.pitch + walker.pitch, pose.yaw + walker.yaw, 0, "YXZ");
    arrow.point(camera, pose, route.at(Math.min(walker.current + STEP, route.length)), lower);
    arrow.visible = walker.current < route.length;
    renderer.render(scene, camera);
  });
}

start().catch((error: unknown) => {
  console.error(error);
  screen.showFailure(failureOf(error));
});
