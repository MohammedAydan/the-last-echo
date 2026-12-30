/**
 * The plateau's relief: how high the open ground is at a point, with the cuts
 * taken out of it.
 *
 * Moved from `packages/game-runtime/src/visuals/site.ts`. The maths is unchanged;
 * only the way a caller gets at it changed, and that is deliberate — see
 * `createRelief` below.
 */
import { fbm } from "./noise.js";

/** The playable area in metres, as the level manifest describes it. */
export interface Bounds {
  readonly x: number;
  readonly z: number;
}

/** A rectangle a structure takes out of the plateau, in world metres. */
export interface Cut {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
}

/** Metres over which the relief field repeats, so it tiles without a seam. */
export const RELIEF_SPAN = 512;

/** How far the field's own coordinates are warped, as a fraction of the span. */
export const RELIEF_WARP = 0.045;

/**
 * The stair notch: the trench a quarry flight sits in, cut into the plateau.
 *
 * The pit is not walked into, it is dropped into. The flight begins at `x0` and
 * its head is `drop` below the plateau, so the first treads sit under the
 * surface a player is standing on: they step off the rim at `x0` and fall 1.28 m
 * onto the stair head, then walk the rest. That is the entry to the level, and a
 * notch cut as a floor mesh beside the terrain is a second surface to keep in
 * agreement with this one; the notch belongs in the field the ground, the props
 * and the rock mask all read.
 *
 * The floor is the flight itself - a stepped height field, `riser` per `tread` -
 * so the ground under the stair boxes and the boxes agree, and the risers are
 * faces the rock mask exposes on its own.
 */
export interface ReliefNotch {
  /** West edge, where the plateau ends and the drop begins. */
  readonly x0: number;
  /** East edge, where the notch meets the pit floor. */
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
  /** Metres the stair head sits below the plateau at `x0`. */
  readonly drop: number;
  /** Metres per riser. */
  readonly riser: number;
  /** Metres per tread, along +x. */
  readonly tread: number;
  /** The level the flight descends to. The floor never goes below it. */
  readonly floor: number;
}

/**
 * The pit's west flight, as the level's numbers close.
 *
 * The pit's west wall is at x 3.00 and the flight begins at x 1.40, so the run is
 * 1.60 m. The entry is a 1.28 m fall onto the stair head, and the pit floor is
 * 2.80 m below the rim (the `pit_main` structure: 2.8 m deep). The flight
 * therefore covers 2.80 - 1.28 = 1.52 m in six risers of 0.2533 - under
 * `STEP_HEIGHT` 0.35, which is the number the entry was specified on: a foot
 * lands on the next tread, and a 0.2533 m rise is a step rather than a jump.
 *
 * The first five treads sit between x 1.40 and 2.73, all of them below the
 * plateau a player is standing on. That is the design: the pit is dropped into,
 * not walked into.
 *
 * The masonry kit's staircase is 12 treads of 0.30 from x 1.40 to 5.00 starting
 * at the rim. It cannot sit in this notch: its head is at the rim and the notch's
 * head is 1.28 m lower. The kit needs six treads from -1.28 to the floor, and
 * that is masonry's to change; until it does, the notch is the terrain and the
 * kit's stairs stand 1.06 m proud of it at the head.
 */
export const PIT_STAIR_NOTCH: ReliefNotch = {
  x0: 1.4,
  // Seven treads of 0.2667: the head at -1.28 and six risers below it, the last
  // tread ending at 3.267 just inside the pit, where the pit's own floor takes
  // over. Ending the notch at the wall would cut the last riser off.
  x1: 1.4 + 7 * (1.6 / 6),
  z0: 3.9,
  z1: 5.3,
  drop: 1.28,
  riser: 0.2533,
  tread: 1.6 / 6,
  floor: -2.8,
};

/** The world a relief is sampled in. Fixed for a level, not per call. */
export interface ReliefWorld {
  readonly bounds: Bounds;
  /** The cuts already dug; the relief fades to nothing within three metres of one. */
  readonly cuts?: readonly Cut[];
  /** The stair trench, where one is cut. Its floor is a flight, not a slope. */
  readonly notch?: ReliefNotch;
}

/**
 * Binds a world and returns `(x, z) => height`.
 *
 * Why a sampler and not `(x, z, cuts, bounds)`: the world is fixed for a level and
 * was being re-passed on every call, four times per ground vertex when the normal
 * is computed. A closure binds it once and leaves the hot path as `(x, z) => number`
 * with no allocation per call, which the performance rules require. It also makes
 * the signature extensible: a later field on `ReliefWorld` — a region mask, a
 * second cut set — costs nothing at any call site, because callers hold a function
 * rather than a parameter list. That is the change that would otherwise be
 * expensive once a dozen libraries call this.
 */
export const createRelief = (world: ReliefWorld): ((x: number, z: number) => number) => {
  const cuts = world.cuts ?? [];
  const bounds = world.bounds;
  const notch = world.notch;

  return (x: number, z: number): number => {
    const u = x / RELIEF_SPAN;
    const v = z / RELIEF_SPAN;
    const warpU = (fbm(u * 5, v * 5, 3, 2, 12.9) - 0.5) * RELIEF_WARP;
    const warpV = (fbm(u * 5 + 0.37, v * 5 + 0.11, 3, 2, 44.1) - 0.5) * RELIEF_WARP;
    const field = fbm(u + warpU, v + warpV, 96, 4, 71.3) - 0.5;
    const tilt = Math.sin(x * 0.021 + z * 0.013);
    let value = 0.85 * field + 0.06 * tilt;
    // The notch is the flight, and it replaces the plateau inside its footprint
    // rather than blending with it: the drop at its west edge is a face, not a
    // ramp, because the level's entry is a fall.
    if (
      notch !== undefined &&
      x >= notch.x0 &&
      x < notch.x1 &&
      z > notch.z0 &&
      z < notch.z1
    ) {
      const step = Math.floor((x - notch.x0) / notch.tread);
      return Math.max(notch.floor, -notch.drop - notch.riser * step);
    }
    const edge = Math.min(bounds.x / 2 - Math.abs(x), bounds.z / 2 - Math.abs(z));
    if (edge < 6) value *= Math.max(0, edge) / 6;
    for (const cut of cuts) {
      const dx = Math.max(cut.x0 - x, 0, x - cut.x1);
      const dz = Math.max(cut.z0 - z, 0, z - cut.z1);
      const distance = Math.hypot(dx, dz);
      if (distance < 3) value *= distance / 3;
    }
    return value;
  };
};
