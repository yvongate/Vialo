/** Dessine les images de l'application, sans bibliothèque : l'icône (le V de DESIGN.md) et la rue
 * imaginaire de la présentation. `node assets/make-images.mjs` les réécrit. */
import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

const NIGHT = "#0f1c16";
const ORANGE = "#ff7a1f";
const GREEN = "#4fd897";

/** Une image RGBA, transparente ou d'une couleur unie. */
function canvas(width, height, background) {
  const pixels = new Float64Array(width * height * 4);
  const image = { width, height, pixels };
  if (background) fill(image, [[0, 0], [width, 0], [width, height], [0, height]], background);
  return image;
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Pose une couleur sur un pixel, à la part couverte. */
function paint({ pixels, width }, x, y, color, cover) {
  const i = (y * width + x) * 4;
  const under = pixels[i + 3];
  const alpha = cover + under * (1 - cover);
  if (alpha <= 0) return;
  for (let c = 0; c < 3; c++) {
    pixels[i + c] = (color[c] * cover + pixels[i + c] * under * (1 - cover)) / alpha;
  }
  pixels[i + 3] = alpha;
}

/** Un polygone plein, au bord lissé. */
function fill(image, points, hex) {
  const color = rgb(hex);
  const ys = points.map(([, y]) => y);
  const top = Math.max(0, Math.floor(Math.min(...ys)));
  const bottom = Math.min(image.height, Math.ceil(Math.max(...ys)));
  for (let y = top; y < bottom; y++) {
    const cover = new Float64Array(image.width);
    for (let sub = 0; sub < 4; sub++) {
      const at = y + (sub + 0.5) / 4;
      const crossings = [];
      points.forEach(([x1, y1], i) => {
        const [x2, y2] = points[(i + 1) % points.length];
        if (y1 <= at !== y2 <= at) crossings.push(x1 + ((at - y1) * (x2 - x1)) / (y2 - y1));
      });
      crossings.sort((a, b) => a - b);
      for (let i = 0; i + 1 < crossings.length; i += 2) {
        const from = Math.max(0, crossings[i]);
        const to = Math.min(image.width, crossings[i + 1]);
        for (let x = Math.floor(from); x < to; x++) cover[x] += (Math.min(to, x + 1) - Math.max(from, x)) / 4;
      }
    }
    cover.forEach((part, x) => part > 0 && paint(image, x, y, color, Math.min(1, part)));
  }
}

/** Un trait à bouts ronds. */
function stroke(image, [x1, y1], [x2, y2], thickness, hex) {
  const color = rgb(hex);
  const radius = thickness / 2;
  const [dx, dy] = [x2 - x1, y2 - y1];
  const length = dx * dx + dy * dy || 1;
  const bounds = (a, b, max) => [
    Math.max(0, Math.floor(Math.min(a, b) - radius - 1)),
    Math.min(max, Math.ceil(Math.max(a, b) + radius + 1)),
  ];
  const [left, right] = bounds(x1, x2, image.width);
  const [top, bottom] = bounds(y1, y2, image.height);
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const t = Math.max(0, Math.min(1, ((x + 0.5 - x1) * dx + (y + 0.5 - y1) * dy) / length));
      const distance = Math.hypot(x + 0.5 - x1 - t * dx, y + 0.5 - y1 - t * dy);
      const cover = Math.max(0, Math.min(1, radius - distance + 0.5));
      if (cover > 0) paint(image, x, y, color, cover);
    }
  }
}

function save(name, { width, height, pixels }) {
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const out = y * (width * 4 + 1) + 1 + x * 4;
      for (let c = 0; c < 3; c++) rows[out + c] = Math.round(pixels[i + c]);
      rows[out + 3] = Math.round(pixels[i + 3] * 255);
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const png = [
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ];
  writeFileSync(new URL(name, import.meta.url), Buffer.concat(png));
}

/** Le V, centré, large de `part` fois le côté. La même géométrie que `VMark.tsx`. */
function mark(name, size, part, { background, orange = ORANGE, green = GREEN } = {}) {
  const image = canvas(size, size, background);
  const scale = (size * part) / 108;
  const at = (x, y) => [size / 2 + (x - 54) * scale, size / 2 + (y - 50) * scale];
  stroke(image, at(11.5, 11.5), at(25.5, 37.5), 23 * scale, orange);
  stroke(image, at(35.5, 61.5), at(47.5, 83.5), 23 * scale, orange);
  stroke(image, at(54.5, 88.5), at(96.5, 11.5), 23 * scale, green);
  save(name, image);
}

/** Une rue de sable en perspective : des maisons plates, des arbres, une voiture. */
function street(name) {
  const [width, height] = [780, 1120];
  const image = canvas(width, height, "#c3d6e2");
  const horizon = 520;
  const focal = 520;
  const eye = 1.6;
  /** Un point à `side` mètres de l'axe, `up` mètres du sol, `depth` mètres devant. */
  const at = (side, up, depth) => [
    width / 2 + (focal * side) / depth,
    horizon - (focal * (up - eye)) / depth,
  ];
  /** Un rectangle sur le mur `side`, entre deux profondeurs et deux hauteurs. */
  const wall = (side, from, to, low, high, hex) =>
    fill(image, [at(side, low, from), at(side, low, to), at(side, high, to), at(side, high, from)], hex);

  fill(image, [[0, horizon - 34], [width, horizon - 34], [width, horizon], [0, horizon]], "#cfd9d2");
  fill(image, [[0, horizon], [width, horizon], [width, height], [0, height]], "#c9a97f");
  // L'ombre des maisons de droite sur le sable.
  fill(image, [at(4, 0, 2), at(4, 0, 90), at(0.4, 0, 90), at(1.6, 0, 2)], "#a98a64");

  const fronts = ["#d9b27c", "#e6d3ac", "#bf8f62", "#e9dfc6", "#c99f6b"];
  const trims = ["#b5523a", "#2f7d62", "#35668c", "#c9982f", "#8a4a68"];
  // Du plus loin au plus près, pour que chaque maison cache celles d'après.
  for (let i = 11; i >= 0; i--) {
    for (const side of [-1, 1]) {
      const from = 3 + i * 6;
      const to = from + 5.6;
      const pick = (i * 2 + (side > 0 ? 1 : 0)) % 5;
      const x = side * 5;
      const high = 3.6 + ((i * 7 + (side > 0 ? 3 : 0)) % 4) * 0.8;
      // Le pignon tourné vers nous, puis la façade sur la rue.
      fill(image, [at(x, 0, from), at(side * 11, 0, from), at(side * 11, high, from), at(x, high, from)], "#a67e58");
      wall(x, from, to, 0, high, fronts[pick]);
      wall(x, from, to, high - 0.25, high, "#8c6a4a");
      wall(x, from + 0.6, from + 1.9, 0, 2.2, trims[pick]);
      wall(x, from + 3, from + 4.4, 1, 2.2, "#3d4a50");
      if (high > 4.5) {
        wall(x, from + 0.8, from + 2, 3.2, 4.2, "#3d4a50");
        wall(x, from + 3, from + 4.4, 3.2, 4.2, trims[pick]);
      }
    }
  }

  const disc = ([x, y], radius, hex) => stroke(image, [x, y], [x + 0.01, y], radius * 2, hex);
  // Deux arbres derrière les murs.
  for (const [side, depth] of [[4.6, 17], [-4.7, 34]]) {
    stroke(image, at(side, 0, depth), at(side * 0.9, 4.4, depth), (focal * 0.3) / depth, "#6e5138");
    for (const [dx, dy, r] of [[0, 5, 1.4], [-1.1, 4.5, 1], [0.9, 5.6, 1.1]]) {
      disc(at(side * 0.9 + dx, dy, depth), (focal * r) / depth, "#4f7f4a");
    }
  }
  // Les poteaux et leurs fils.
  for (const depth of [40, 22, 11]) {
    stroke(image, at(-3.8, 0, depth), at(-3.8, 6.5, depth), (focal * 0.14) / depth, "#5b4a3c");
    stroke(image, at(-4.4, 6.2, depth), at(-3.2, 6.2, depth), (focal * 0.1) / depth, "#5b4a3c");
  }
  for (const shift of [-4.3, -3.3]) stroke(image, at(shift, 6.3, 6), at(shift, 6.3, 60), 1.6, "#5b5b57");
  // La voiture garée à gauche.
  const side = -3.2;
  wall(side, 8, 11, 0.35, 1, "#b23f2c");
  wall(side, 8.7, 10.4, 1, 1.55, "#8f2f20");
  fill(image, [at(side, 0.35, 8), at(side - 1.4, 0.35, 8), at(side - 1.4, 1, 8), at(side, 1, 8)], "#c84a34");
  for (const depth of [8.5, 10.5]) disc(at(side, 0.35, depth), (focal * 0.34) / depth, "#24221f");

  save(name, image);
}

mark("icon.png", 1024, 0.52, { background: NIGHT });
mark("adaptive-foreground.png", 1024, 0.36);
mark("adaptive-monochrome.png", 1024, 0.36, { orange: "#ffffff", green: "#ffffff" });
mark("splash-logo.png", 1152, 0.42);
// Android ne garde que la forme de cette petite icône, dans la barre d'état.
mark("notification-icon.png", 96, 0.85, { orange: "#ffffff", green: "#ffffff" });
street("rue.png");
