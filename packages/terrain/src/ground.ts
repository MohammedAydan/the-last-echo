/**
 * The ground as an answer, not as a number.
 *
 * `createRelief` returns 0 inside a cut. That zero means "the field is not
 * defined here" and it is indistinguishable from ground that happens to be at
 * zero, so every caller has to remember the convention. In one afternoon three
 * of them did not: the player controller read the pit as plateau height, sixteen
 * props were placed at y = 0 over a 2.8 m excavation, and a foundation table
 * marked four pieces "no sink needed" when they stood two metres below the rim.
 *
 * A convention people have to remember is not a contract. This is: the sampler
 * says which surface it found, so a caller cannot treat a cut as ground without
 * matching on it, and the type checker is what stops them.
 */
import { createRelief, type Bounds, type Cut } from "./relief.js";

/** A surface that covers part of the plateau and has its own height. */
export interface CutSurface {
  /** True when this surface covers the point. Rotation and shape are the caller's business. */
  readonly covers: (x: number, z: number) => boolean;
  /** Height of that surface at the point. */
  readonly height: (x: number, z: number) => number;
}

/**
 * What the ground is at a point.
 *
 * Four answers, because there are four questions and they are not the same one:
 *
 *  - `plateau`: the ground the level is built on.
 *  - `ledge`: solid ground at the top of a cut, inside its opening and outside
 *    its floor. Something standing entirely on it is on ground.
 *  - `cut`: a cut with a floor under the point, carrying that floor's height.
 *  - `cut-no-floor`: a cut with no floor under the point and no measured height
 *    at all. The field is absent rather than null: a null is a value, and there
 *    is no value here. A plausible zero is the same lie that put a player on the
 *    number 0 over the excavation for a day.
 */
export type GroundSample =
  | { readonly kind: "plateau"; readonly height: number }
  | { readonly kind: "ledge"; readonly height: number; readonly cut: Cut }
  | { readonly kind: "cut"; readonly height: number; readonly cut: Cut }
  | { readonly kind: "cut-no-floor"; readonly cut: Cut };

export interface GroundWorld {
  readonly bounds: Bounds;
  readonly cuts?: readonly Cut[];
  /** Cut floors, innermost first. The first that covers the point wins. */
  readonly surfaces?: readonly CutSurface[];
  /** Ledge bands: solid ground inside a cut's opening, outside its floor. */
  readonly ledges?: readonly CutSurface[];
}

export const createGround = (world: GroundWorld): ((x: number, z: number) => GroundSample) => {
  const relief = createRelief(world.cuts === undefined ? { bounds: world.bounds } : { bounds: world.bounds, cuts: world.cuts });
  const cuts = world.cuts ?? [];
  const surfaces = world.surfaces ?? [];
  const ledges = world.ledges ?? [];
  const inside = (x: number, z: number, cut: Cut): boolean =>
    x > cut.x0 && x < cut.x1 && z > cut.z0 && z < cut.z1;

  return (x: number, z: number): GroundSample => {
    for (const surface of surfaces) {
      if (!surface.covers(x, z)) continue;
      const cut = cuts.find((candidate) => inside(x, z, candidate));
      return { kind: "cut", height: surface.height(x, z), cut: cut ?? { x0: x, x1: x, z0: z, z1: z } };
    }
    const cut = cuts.find((candidate) => inside(x, z, candidate));
    if (cut !== undefined) {
      // The ledge is ground, at the height of the plateau it was cut into, and it
      // sits inside the cut rectangle. Naming it separately is what stops "solid
      // ground at the top of the excavation" and "nothing measured here" from
      // being the same answer.
      for (const ledge of ledges) {
        if (ledge.covers(x, z)) return { kind: "ledge", height: ledge.height(x, z), cut };
      }
      // A cut with no floor registered is still a cut: saying "plateau" there
      // would be the same lie in a new place, and inventing a height would be
      // the same lie the other way round.
      return { kind: "cut-no-floor", cut };
    }
    return { kind: "plateau", height: relief(x, z) };
  };
};

/**
 * What the ground is under a footprint, not under a point.
 *
 * A piece that overhangs a cut is the case the zero sentinel hid: half its
 * footprint is over the floor and half on the plateau, and a single number for
 * the whole footprint cannot say so. Sampling the footprint and reporting the
 * mix makes the decision explicit — a straddling piece is held by the floor it
 * overhangs, not by the lip — instead of leaving it to whoever happens to look.
 */
export interface FootprintSample {
  /** True when the footprint covers both plateau and cut. */
  readonly straddles: boolean;
  readonly allCut: boolean;
  readonly allPlateau: boolean;
  /** Every sample is on a ledge: solid ground at the top of a cut. */
  readonly allLedge: boolean;
  /** True when any sample sits in a cut that declares no floor. */
  readonly hasMissingFloor: boolean;
  /** The kinds found under the footprint, so a caller can name the mix. */
  readonly kinds: readonly string[];
  /**
   * Lowest and highest surface under the footprint, from the samples that have
   * one. Null when no sample does, which is the condition that refuses: there is
   * no measured height anywhere under this footprint.
   */
  readonly lowest: number | null;
  readonly highest: number | null;
  readonly samples: readonly GroundSample[];
}

export const sampleFootprint = (
  ground: (x: number, z: number) => GroundSample,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  steps = 4,
): FootprintSample => {
  const samples: GroundSample[] = [];
  const count = Math.max(1, Math.floor(steps));
  for (let i = 0; i <= count; i += 1) {
    for (let j = 0; j <= count; j += 1) {
      samples.push(ground(x0 + ((x1 - x0) * i) / count, z0 + ((z1 - z0) * j) / count));
    }
  }
  const anyCut = samples.some((sample) => sample.kind === "cut");
  const anyPlateau = samples.some((sample) => sample.kind === "plateau");
  const anyLedge = samples.some((sample) => sample.kind === "ledge");
  const heights = samples
    .map((sample) => (sample.kind === "cut-no-floor" ? null : sample.height))
    .filter((height): height is number => height !== null);
  return {
    straddles: anyCut && anyPlateau,
    allCut: anyCut && !anyPlateau && !anyLedge,
    allPlateau: anyPlateau && !anyCut && !anyLedge,
    allLedge: anyLedge && !anyCut && !anyPlateau,
    hasMissingFloor: samples.some((sample) => sample.kind === "cut-no-floor"),
    kinds: [...new Set(samples.map((sample) => sample.kind))].sort(),
    lowest: heights.length === 0 ? null : Math.min(...heights),
    highest: heights.length === 0 ? null : Math.max(...heights),
    samples,
  };
};
