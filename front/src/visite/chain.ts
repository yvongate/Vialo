/** Une rue filmée en plusieurs morceaux (E05-REQ-06) : une seule marche de A à B, et à l'écran la
 * scène du morceau où l'on est. Au plus deux scènes en mémoire : la montrée et une voisine. */
import { MathUtils } from "three";

import { STEP, type Walker } from "./walk.ts";

export type PieceStatus = "loading" | "failed" | null;

export class Chain<Scene> {
  /** Le rang du morceau montré. */
  shown = 0;
  readonly length: number;
  private readonly lengths: number[];
  private readonly starts: number[] = [0];
  private readonly scenes = new Map<number, Scene>();
  private readonly load: (index: number) => Promise<Scene>;
  private readonly drop: (scene: Scene) => void;
  private pending: number | null = null;
  private loading: Promise<void> = Promise.resolve();
  private broken: number | null = null;
  /** Le morceau où le visiteur veut aller et qui n'est pas là. */
  private awaited: number | null = null;
  private mustStop = false;
  /** La place où l'on a été arrêté faute de morceau : le dire tant que l'on n'en bouge pas. */
  private failedAt: number | null = null;

  constructor(
    lengths: number[],
    first: Scene,
    load: (index: number) => Promise<Scene>,
    drop: (scene: Scene) => void,
    shown = 0,
  ) {
    this.lengths = lengths;
    for (const length of lengths) this.starts.push(this.starts[this.starts.length - 1] + length);
    this.length = this.starts[lengths.length];
    this.shown = shown;
    this.scenes.set(shown, first);
    this.load = load;
    this.drop = drop;
  }

  get scene(): Scene {
    return this.scenes.get(this.shown)!;
  }

  /** La place du visiteur dans le morceau montré, qui en garde les bords tant que la suite manque. */
  local(position: number): number {
    return MathUtils.clamp(position - this.starts[this.shown], 0, this.lengths[this.shown]);
  }

  /** Aller loin d'un coup (le trait), sans charger les morceaux traversés. */
  seek(walker: Walker, position: number): void {
    walker.go(position, true);
    if (this.at(walker.target) !== this.shown) walker.current = walker.target;
  }

  /** Ne garde que la scène montrée, une fois le chargement en cours fini. */
  async release(): Promise<void> {
    await this.loading;
    this.mustStop = false;
    this.dropOthers();
  }

  /** À chaque image : change de morceau quand il faut, et prépare la voisine. */
  follow(walker: Walker): PieceStatus {
    if (this.mustStop) {
      // Le chargement a échoué : on reste au bord, et le prochain pas réessaie.
      this.mustStop = false;
      walker.walking = 0;
      walker.current = walker.target = this.starts[this.shown] + this.local(walker.current);
      this.failedAt = walker.target;
    }
    if (this.failedAt !== walker.target) this.failedAt = null;
    const wanted = this.at(walker.current);
    this.awaited = null;
    if (wanted !== this.shown) {
      if (this.scenes.has(wanted)) this.shown = wanted;
      else {
        this.awaited = wanted;
        this.hold(walker, wanted);
        this.request(wanted);
        return "loading";
      }
    }
    const local = this.local(walker.current);
    const length = this.lengths[this.shown];
    if (local > (length * 2) / 3) this.prepare(this.shown + 1);
    else if (local < length / 3) this.prepare(this.shown - 1);
    const isAtBrokenEdge =
      (this.broken === this.shown + 1 && local > length - STEP) ||
      (this.broken === this.shown - 1 && local < STEP);
    // Après un saut, le morceau qui manque n'est pas voisin : aucun bord ne le désigne.
    return isAtBrokenEdge || this.failedAt !== null ? "failed" : null;
  }

  /** Le morceau d'une position ; une jointure appartient au morceau déjà montré. */
  private at(position: number): number {
    const start = this.starts[this.shown];
    if (position >= start && position <= start + this.lengths[this.shown]) return this.shown;
    const next = this.starts.findIndex((mark) => mark > position);
    return next === -1 ? this.lengths.length - 1 : Math.max(0, next - 1);
  }

  /** En marchant vers un morceau pas encore là, on attend à la jointure. */
  private hold(walker: Walker, wanted: number): void {
    if (Math.abs(wanted - this.shown) !== 1) return;
    const isAhead = wanted > this.shown;
    const edge = this.starts[isAhead ? wanted : this.shown];
    walker.current = edge;
    if (walker.walking) walker.go(edge + walker.walking * STEP);
  }

  private prepare(index: number): void {
    // Un voisin qui a échoué ne se redemande que si l'on y va.
    if (index !== this.broken) this.request(index);
  }

  private request(index: number): void {
    if (this.pending !== null || index < 0 || index >= this.lengths.length) return;
    if (this.scenes.has(index)) return;
    this.pending = index;
    if (this.broken === index) this.broken = null;
    // La place est libérée avant : jamais plus de deux scènes en mémoire.
    this.dropOthers();
    this.loading = this.load(index).then(
      (scene) => {
        this.pending = null;
        this.scenes.set(index, scene);
      },
      (error: unknown) => {
        console.warn(error);
        this.pending = null;
        this.broken = index;
        // Préparé d'avance, personne ne l'attend : rien à arrêter.
        this.mustStop = this.awaited === index;
      },
    );
  }

  private dropOthers(): void {
    for (const [other, old] of this.scenes) {
      if (other === this.shown) continue;
      this.scenes.delete(other);
      this.drop(old);
    }
  }
}
