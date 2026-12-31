/** La rue dans ses deux sens (E05-REQ-08) : un seul marcheur, l'enchaînement du sens montré, et le
 * demi-tour vers le même endroit de l'autre sens. */
import type { Way } from "../common/api.ts";
import { Chain, type PieceStatus } from "./chain.ts";
import type { Junction } from "./crossing.ts";
import { Walker } from "./walk.ts";

export type StreetStatus = PieceStatus | "turning" | "turnFailed";

/** En mètres : assez près d'un bout pour y être. */
const AT_END_M = 0.05;
/** En mètres : jusqu'où s'étend l'endroit d'un tour complet, de chaque côté. */
const TURN_REACH_M = 0.5;

const total = (lengths: number[]) => lengths.reduce((sum, length) => sum + length, 0);

/** Le morceau qui contient une position. */
function pieceAt(lengths: number[], position: number): number {
  let end = 0;
  const index = lengths.findIndex((length) => (end += length) >= position);
  return index === -1 ? lengths.length - 1 : index;
}

export class Street<Scene> {
  way: Way = "out";
  chain: Chain<Scene>;
  readonly walker: Walker;
  private readonly lengths: Record<Way, number[]>;
  private readonly load: (way: Way, index: number) => Promise<Scene>;
  private readonly drop: (scene: Scene) => void;
  private readonly turns: Record<Way, number[]>;
  /** La place du visiteur, immobile pendant le demi-tour. */
  private turningAt: number | null = null;
  /** La place où un demi-tour a échoué : le dire tant que l'on n'en bouge pas. */
  private failedAt: number | null = null;
  /** Vrai une fois parti du départ : on n'arrive à ce bout qu'en y revenant. */
  private hasLeftStart = false;

  /** `lengths` : la longueur de chaque morceau, dans l'ordre de la marche ; `back` est vide si le
   * retour n'existe pas. `first` : la scène du premier morceau du sens `way`, ou du dernier avec
   * `isFromEnd`, qui ouvre la rue à la fin de la marche. `turns` : les tours complets filmés, en
   * mètres depuis le départ de chaque sens. */
  constructor(
    lengths: Record<Way, number[]>,
    first: Scene,
    load: (way: Way, index: number) => Promise<Scene>,
    drop: (scene: Scene) => void,
    way: Way = "out",
    turns: Record<Way, number[]> = { out: [], back: [] },
    isFromEnd = false,
  ) {
    this.lengths = lengths;
    this.load = load;
    this.drop = drop;
    this.way = way;
    this.chain = this.chainOf(way, first, isFromEnd ? lengths[way].length - 1 : 0);
    this.walker = new Walker(this.chain.length);
    // Posé, et non demandé : sinon la marche glisserait depuis le départ.
    if (isFromEnd) this.walker.current = this.walker.target = this.chain.length;
    this.turns = turns;
    this.walker.stops = turns[way];
  }

  /** On est à un endroit filmé en 360 (E07-REQ-04). */
  get isAtTurn(): boolean {
    const { current } = this.walker;
    return this.turningAt === null && this.turns[this.way].some((at) => Math.abs(at - current) <= TURN_REACH_M);
  }

  get canTurn(): boolean {
    return this.lengths.back.length > 0;
  }

  /** Le bout de rue où l'on est arrivé : devant soi à la fin de la marche, dans son dos après être
   * revenu au départ. */
  get junction(): Junction | null {
    const { current, length } = this.walker;
    const isAhead = current >= length - AT_END_M;
    if (this.turningAt !== null || (!isAhead && !(this.hasLeftStart && current <= AT_END_M))) {
      return null;
    }
    return { end: isAhead === (this.way === "out") ? "B" : "A", isBehind: !isAhead };
  }

  /** Aller à un endroit de la rue, de 0 au point A à 1 au point B. */
  seek(along: number): void {
    if (this.turningAt !== null) return;
    const share = this.way === "out" ? along : 1 - along;
    this.chain.seek(this.walker, share * this.chain.length);
  }

  /** À chaque image : change de morceau quand il faut. */
  follow(): StreetStatus {
    const { walker } = this;
    if (this.turningAt !== null) {
      walker.walking = 0;
      walker.current = walker.target = this.turningAt;
      return "turning";
    }
    if (this.failedAt !== null && walker.target !== this.failedAt) this.failedAt = null;
    const status = this.chain.follow(walker);
    if (walker.current > AT_END_M) this.hasLeftStart = true;
    return this.failedAt === null ? status : "turnFailed";
  }

  /** Repart dans l'autre sens, au même endroit d'après la part de trajet parcourue. La scène montrée
   * le reste jusqu'à l'arrivée de la nouvelle. */
  async turnAround(): Promise<void> {
    if (this.turningAt !== null || !this.canTurn) return;
    const { walker } = this;
    const here = walker.current;
    this.turningAt = here;
    this.failedAt = null;
    const way: Way = this.way === "out" ? "back" : "out";
    const position = (1 - here / this.chain.length) * total(this.lengths[way]);
    const index = pieceAt(this.lengths[way], position);
    try {
      // La voisine préparée s'en va avant : jamais plus de deux scènes en mémoire.
      await this.chain.release();
      const scene = await this.load(way, index);
      this.drop(this.chain.scene);
      this.chain = this.chainOf(way, scene, index);
      this.way = way;
      walker.length = this.chain.length;
      walker.stops = this.turns[way];
      walker.current = walker.target = position;
      walker.yaw = walker.pitch = 0;
      this.hasLeftStart = false;
    } catch (error) {
      console.warn(error);
      walker.current = walker.target = this.failedAt = here;
    } finally {
      this.turningAt = null;
      walker.walking = 0;
    }
  }

  private chainOf(way: Way, scene: Scene, index: number): Chain<Scene> {
    return new Chain(this.lengths[way], scene, (i) => this.load(way, i), this.drop, index);
  }
}
