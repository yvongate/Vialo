/** Relit un code QR depuis son tracé SVG, d'après la norme ISO 18004 et sans la bibliothèque qui
 * l'écrit. Suffisant pour nos adresses : versions 1 à 6, correction M, mode octets. Le tracé est
 * parfait, la correction d'erreurs ne sert donc pas.
 */

/** Blocs d'une version en correction M : leur nombre, et les octets de données de chacun. */
const BLOCKS = [[1, 16], [1, 28], [1, 44], [2, 32], [2, 43], [4, 27]];

const MASKS: ((row: number, column: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

export function readQrPath(path: string): string {
  const dark = new Set<string>();
  let size = 0;
  for (const [, x, y] of path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    dark.add(`${y} ${x}`);
    size = Math.max(size, Number(x) + 1, Number(y) + 1);
  }
  const isDark = (row: number, column: number) => dark.has(`${row} ${column}`);
  const version = (size - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > BLOCKS.length) {
    throw new Error(`Taille inattendue : ${size}`);
  }

  // Les trois repères : sans eux, aucun appareil ne trouve le code.
  for (const [top, left] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 7; c++) {
        const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        if (isDark(top + r, left + c) !== (ring !== 2)) throw new Error("Repère absent");
      }
    }
  }

  // Niveau de correction et masque, écrits à côté du repère du haut à gauche.
  const places = [
    [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8], [7, 8], [8, 8],
    [8, 7], [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  ];
  const format = places.reduce((bits, [r, c], i) => bits | (Number(isDark(r, c)) << i), 0) ^ 0x5412;
  if (format >> 13 !== 0) throw new Error("La correction attendue est M");
  const mask = MASKS[(format >> 10) & 7];

  const isReserved = (r: number, c: number) =>
    (r <= 8 && (c <= 8 || c >= size - 8)) ||
    (r >= size - 8 && c <= 8) ||
    r === 6 ||
    c === 6 ||
    (version > 1 && Math.abs(r - (size - 7)) <= 2 && Math.abs(c - (size - 7)) <= 2);

  // Les bits montent et descendent par colonnes de deux, de droite à gauche.
  const bits: number[] = [];
  let upward = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) {
      const row = upward ? size - 1 - i : i;
      for (const column of [right, right - 1]) {
        if (!isReserved(row, column)) bits.push(Number(isDark(row, column) !== mask(row, column)));
      }
    }
    upward = !upward;
  }

  // Les octets de données sont entrelacés entre les blocs.
  const byte = (at: number) => bits.slice(at * 8, at * 8 + 8).reduce((value, bit) => value * 2 + bit, 0);
  const [count, length] = BLOCKS[version - 1];
  const data: number[] = [];
  for (let block = 0; block < count; block++) {
    for (let i = 0; i < length; i++) data.push(byte(i * count + block));
  }
  const stream = data.map((value) => value.toString(2).padStart(8, "0")).join("");
  if (stream.slice(0, 4) !== "0100") throw new Error("Le mode attendu est « octets »");
  const characters = parseInt(stream.slice(4, 12), 2);
  return Array.from({ length: characters }, (_, i) =>
    String.fromCharCode(parseInt(stream.slice(12 + i * 8, 20 + i * 8), 2)),
  ).join("");
}
