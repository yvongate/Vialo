import { SparkRenderer as SplatRenderer, SplatMesh } from "@sparkjsdev/spark";
import { MathUtils, PerspectiveCamera, Scene, WebGLRenderer } from "three";
import { FloorArrow, LOWER_VIEW } from "./arrow";
import type { Neighbor, Way } from "./common/api.ts";
import {
  entryOf,
  mapUrl,
  neighborUrl,
  noteCrossing,
  openedFromMap,
  sourceOf,
  tabMemory,
} from "./common/pages.ts";
import { applyPreferences } from "./common/preferences.ts";
import { TEXTS } from "./common/texts.ts";
import { Route, turnsAlong } from "./route";
import { arrowsAt } from "./visite/crossing.ts";
import {
  checked,
  failureOf,
  LoadError,
  readManifest,
  readNeighbors,
  readScene,
  readStreet,
} from "./visite/load.ts";
import { Screen } from "./visite/screen.ts";
import { Street } from "./visite/street.ts";
import { dragView, holdButton, STEP } from "./visite/walk.ts";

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
/** Le bout par lequel une flèche nous a fait entrer. */
const entry = entryOf(location.search);

const memory = tabMemory();

function toMap(): void {
  const isBehind = openedFromMap(memory, document.referrer, location.origin, missionId);
  if (isBehind && history.length > 1) history.back();
  // Venu d'une rue voisine : la carte prend la place de la visite, pour que le retour n'y ramène pas.
  else location[entry ? "replace" : "assign"](mapUrl(missionId, location.search));
}

// Les rues faites qui touchent celle-ci. Sans réponse, pas de flèche : redemandé au bout suivant.
let neighbors: Neighbor[] | null = null;
let isAsking = false;
function askNeighbors(): void {
  if (!missionId || neighbors || isAsking) return;
  isAsking = true;
  readNeighbors(missionId, fetch.bind(window))
    .then((found) => (neighbors = found), console.warn)
    .finally(() => (isAsking = false));
}

const screen = Screen(document.getElementById("ui")!, {
  texts,
  onMap: embedded("packed-manifest") ? null : toMap,
  onRetry: () => location.reload(),
  // La rue voisine prend la place de celle-ci : le retour ferme toujours la visite.
  onCross: ({ neighbor }) => {
    noteCrossing(memory, document.referrer, location.origin, missionId, neighbor.mission_id);
    location.replace(neighborUrl(neighbor.mission_id, neighbor.neighbor_end, location.search));
  },
  onResume: () => resumeWalk(),
  canFullscreen: document.fullscreenEnabled && !("ReactNativeWebView" in window),
});

/** « Reprendre la marche » : branché quand la rue est ouverte. */
let resumeWalk = () => {};

/** Où sont les scènes de chaque sens : dans l'API, ou dans un dossier de ce PC (l'aller seul). */
async function findFolders(): Promise<Record<Way, string[]>> {
  if (source.kind === "folder") return { out: [`/${encodeURIComponent(source.name)}`], back: [] };
  const street = await readStreet(source.id, fetch.bind(window));
  screen.setStreet(street.name, street.author);
  document.title = `Vialo : ${street.name}`;
  if (street.folders.out.length === 0) throw new LoadError("missing");
  return street.folders;
}

async function start(): Promise<void> {
  const packed = embedded("packed-manifest");
  const folders: Record<Way, string[]> = packed ? { out: [""], back: [] } : await findFolders();
  const read = (way: Way) => Promise.all(folders[way].map((folder) => readManifest(folder, fetch.bind(window))));
  const manifests = packed
    ? { out: [checked(JSON.parse(packed))], back: [] }
    : { out: await read("out"), back: await read("back") };
  const routes = {
    out: manifests.out.map((manifest) => new Route(manifest.path)),
    back: manifests.back.map((manifest) => new Route(manifest.path)),
  };

  const renderer = new WebGLRenderer({ canvas, antialias: false });
  const camera = new PerspectiveCamera(manifests.out[0].vertical_fov_deg, 1, 0.05, 200);
  const scene = new Scene();
  let dirty = true;
  const splatRenderer = new SplatRenderer({ renderer });
  scene.add(splatRenderer);

  /** La scène d'un morceau, prête à être montrée. */
  async function loadPiece(
    way: Way,
    index: number,
    onProgress: (percent: number) => void = () => {},
  ): Promise<SplatMesh> {
    const { scene_file: file } = manifests[way][index];
    const packedScene = embedded("packed-scene");
    const splats = new SplatMesh({
      fileBytes: packedScene
        ? Uint8Array.from(atob(packedScene), (character) => character.charCodeAt(0))
        : await readScene(`${folders[way][index]}/${file}`, fetch.bind(window), onProgress),
      fileName: file,
      lod: true, // permet d'afficher moins de points pendant le mouvement
    });
    await splats.initialized;
    return splats;
  }

  // Entrer par B, c'est marcher vers A : le retour.
  const way: Way = entry === "B" && folders.back.length ? "back" : "out";
  // Sans retour, entrer par B ouvre l'aller à sa fin.
  const isFromEnd = entry === "B" && way === "out";
  const street = new Street(
    { out: routes.out.map((route) => route.length), back: routes.back.map((route) => route.length) },
    await loadPiece(way, isFromEnd ? folders[way].length - 1 : 0, screen.setLoading),
    loadPiece,
    (old) => old.dispose(),
    way,
    { out: turnsAlong(routes.out), back: turnsAlong(routes.back) },
    isFromEnd,
  );
  const { walker } = street;
  askNeighbors();
  let wasAtJunction = false;
  let onStage = street.chain.scene;
  scene.add(onStage);
  const arrow = new FloorArrow();
  scene.add(arrow);

  let isLooking = false; // l'encart du regard tout autour est montré
  let rest = Infinity; // secondes écoulées depuis le dernier mouvement
  let lower = LOWER_VIEW; // hauteur de la flèche dans l'image

  const halfAngle = (degrees: number) => Math.tan(MathUtils.degToRad(degrees / 2));

  const resize = () => {
    const manifest = manifests[street.way][street.chain.shown];
    const halfHeight = halfAngle(manifest.vertical_fov_deg);
    const halfWidth = halfAngle(manifest.horizontal_fov_deg + EXTRA_WIDTH_DEG);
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
    // La répétition d'une touche maintenue ne relance pas la marche arrêtée sur un tour complet.
    if (!event.repeat) walker.walking = keys[event.code];
  });
  addEventListener("keyup", (event) => {
    if (event.code in keys) walker.walking = 0;
  });
  addEventListener("blur", () => (walker.walking = 0));

  holdButton(screen.forward, 1, walker);
  holdButton(screen.backward, -1, walker);
  screen.slider.addEventListener("input", () => street.seek(Number(screen.slider.value)));
  screen.turn.addEventListener("click", () => void street.turnAround());
  resumeWalk = () => walker.faceForward();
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

  screen.showVisit(
    [...manifests.out, ...manifests.back].some((manifest) => !manifest.anonymized),
    street.canTurn,
  );
  resize(); // les commandes sont là : la flèche passe au-dessus

  let quality = 1; // qualité en mouvement, baissée si l'appareil ne suit pas
  let average = 0;
  let before = performance.now();
  renderer.setAnimationLoop((now) => {
    const elapsed = (now - before) / 1000;
    const seconds = Math.min(elapsed, 0.1);
    before = now;
    const moving = walker.advance(seconds);
    const status = street.follow();
    screen.setPiece(status);
    const { chain, junction } = street;
    if (junction && !wasAtJunction) askNeighbors();
    wasAtJunction = junction !== null;
    const isComing = status === "loading"; // la scène de ce bout n'est pas encore à l'écran
    screen.setCrossing(arrowsAt(neighbors ?? [], isComing ? null : junction), junction?.isBehind);
    const isAtTurn = !isComing && street.isAtTurn;
    walker.allAround = isAtTurn;
    const seen = walker.seenAngle / (2 * Math.PI) + manifests[street.way][chain.shown].horizontal_fov_deg / 360;
    if (screen.setLookAround(isAtTurn, seen) !== isLooking) {
      isLooking = !isLooking;
      resize(); // le panneau a changé de hauteur
    }
    if (chain.scene !== onStage) {
      scene.remove(onStage);
      onStage = chain.scene;
      scene.add(onStage);
      resize();
    }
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
    screen.setWalk(chain.length ? walker.target / chain.length : 0, street.way === "back");
    // Le moteur affine l'image en plusieurs passes et son signal `onDirty` peut se perdre en route.
    const { dirty: stale, lodDirty, sorting, display, current: latest } = splatRenderer;
    const refining = stale || lodDirty || sorting || display !== latest;
    if (!dirty && !refining) return;
    dirty = false;
    const route = routes[street.way][chain.shown];
    const local = chain.local(walker.current);
    const pose = route.at(local);
    camera.position.copy(pose.position);
    camera.rotation.set(pose.pitch + walker.pitch, pose.yaw + walker.yaw, 0, "YXZ");
    arrow.point(camera, pose, route.at(Math.min(local + STEP, route.length)), lower);
    arrow.visible = walker.current < chain.length && !isLooking;
    renderer.render(scene, camera);
  });
}

start().catch((error: unknown) => {
  console.error(error);
  screen.showFailure(failureOf(error));
});
