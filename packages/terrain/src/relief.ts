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

/** The world a relief is sampled in. Fixed for a level, not per call. */
export interface ReliefWorld {
  readonly bounds: Bounds;
  /** The cuts already dug; the relief fades to nothing within three metres of one. */
  readonly cuts?: readonly Cut[];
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

  return (x: number, z: number): number => {
    const u = x / RELIEF_SPAN;
    const v = z / RELIEF_SPAN;
    const warpU = (fbm(u * 5, v * 5, 3, 2, 12.9) - 0.5) * RELIEF_WARP;
    const warpV = (fbm(u * 5 + 0.37, v * 5 + 0.11, 3, 2, 44.1) - 0.5) * RELIEF_WARP;
    const field = fbm(u + warpU, v + warpV, 96, 4, 71.3) - 0.5;
    const tilt = Math.sin(x * 0.021 + z * 0.013);
    let value = 0.85 * field + 0.06 * tilt;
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
