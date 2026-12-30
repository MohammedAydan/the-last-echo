/**
 * Where the ground is the apron's gravel and where it is the plateau's sand,
 * as a continuous weight instead of a rectangle test.
 *
 * The apron used to be a material choice: `insideCut(cuts, x, z, 6)` was true or
 * false, and the clipmap bucketed whole triangles by it. That put a hard edge
 * along a six metre offset of each cut, and because the cuts are axis-aligned
 * rectangles the offset is made of straight segments meeting at right angles -
 * the loudest artificial signal a natural surface can carry. It was measured on
 * a frame before it was fixed: the local contrast steps from a standard
 * deviation of 31 to 6 across one line, and the line runs dead straight across
 * the middle of the picture.
 *
 * This module is the field that replaces it. It is the same information the
 * rectangle test had - how far a point is from a cut - turned into a distance,
 * with the contour pushed around by noise so it is not an offset any more. The
 * same shape already carries the camp clearing (`ground-weight.ts`): a baked
 * weight sampled per pixel, because the per-vertex weight's resolution runs from
 * 0.15 m under the player to 19.2 m at the horizon and a boundary cannot be
 * smooth when its fidelity is a function of where the viewer stands.
 */

/** One cut, as the level states it: an axis-aligned rectangle in metres. */
import type { GroundKind } from "@echo/gameplay";

export interface ApronCut {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
}

export interface ApronOptions {
  /** How far outside a cut the apron starts, in metres. The old margin, 6. */
  readonly offset: number;
  /**
   * How far the contour wanders from that offset, in metres.
   *
   * This is what breaks the rectangle. Its own slope measures 0.30 m/m on average
   * and 1.11 at the worst point, which is steep enough that the 0.5 contour is no
   * longer distance-like, and that is deliberate: the contour crosses a line
   * drawn parallel to the cut every 7.5 m on average, so a footstep boundary is
   * ragged without chattering. Keep it. Lowering it straightens the edge back
   * toward the rectangle offset that this replaced.
   */
  readonly wander: number;
  /**
   * Nominal width of the weight's transition, in metres.
   *
   * Nominal, because the wander compresses it. Measured on a 20 by 7 m cut at a
   * 0.25 m grid, two thirds of the mid-band samples have a weight gradient
   * steeper than 1 m per metre, so the mix is crisper than this number in most
   * places. That is the intended look - a sand edge is crisp - but do not read
   * `band` as the width of the visible transition.
   *
   * The lever for a softer edge is this number, not `wander`. Widening the band
   * lowers the field's slope; narrowing the wander would straighten the contour,
   * which is the one thing this field exists to stop. See `wander`.
   */
  readonly band: number;
  /** Wavelength of the wander, in metres. */
  readonly noiseMetres: number;
}

export const APRON_OPTIONS: ApronOptions = {
  offset: 6,
  wander: 1.5,
  band: 1,
  noiseMetres: 3,
};

/** Distance from a point to one rectangle, negative inside it. */
const signedDistanceToCut = (cut: ApronCut, x: number, z: number): number => {
  const dx = Math.max(cut.x0 - x, 0, x - cut.x1);
  const dz = Math.max(cut.z0 - z, 0, z - cut.z1);
  const outside = Math.hypot(dx, dz);
  if (outside > 0) return outside;
  // Inside: the distance to the nearest edge, which is the largest of the four.
  return -Math.min(x - cut.x0, cut.x1 - x, z - cut.z0, cut.z1 - z);
};

/** Distance to the nearest cut, negative inside any of them. */
export const distanceToCuts = (cuts: readonly ApronCut[], x: number, z: number): number => {
  let best = Number.POSITIVE_INFINITY;
  for (const cut of cuts) {
    const distance = signedDistanceToCut(cut, x, z);
    if (distance < best) best = distance;
  }
  return best;
};

/**
 * Deterministic value noise, so the same level always produces the same
 * boundary. Two octaves at the same wavelength, offset, is enough to break a
 * straight line without reading as a pattern of its own.
 */
const hash = (x: number, z: number): number => {
  const value = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return value - Math.floor(value);
};

const valueNoise = (x: number, z: number): number => {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = x - x0;
  const fz = z - z0;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash(x0, z0);
  const b = hash(x0 + 1, z0);
  const c = hash(x0, z0 + 1);
  const d = hash(x0 + 1, z0 + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
};

/** Value noise in -1..1 at a stated wavelength in metres. */
export const wanderAt = (x: number, z: number, metres: number): number => {
  const scale = 1 / Math.max(0.001, metres);
  const first = valueNoise(x * scale, z * scale);
  const second = valueNoise(x * scale * 2.17 + 5.3, z * scale * 2.17 + 9.1);
  return (first * 0.65 + second * 0.35) * 2 - 1;
};

const smoothstep = (edge0: number, edge1: number, value: number): number => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/**
 * The apron's weight: 1 on gravel, 0 on sand, smooth across a band that the
 * wander compresses - a nominal 1 m band, crisper than that in most places. The
 * band's own doc says why the lever for a softer edge is `band` and never
 * `wander`.
 *
 * `wanderAt` moves the contour by up to `wander` metres around the offset, so
 * the line follows the ground rather than the rectangle. The band is the width
 * of the mix and is deliberately narrower than the wander: widening the offset
 * would give a fuzzy line that still follows the polygon, which is more
 * conspicuous in sand than a sharp one.
 */
export const apronWeight = (cuts: readonly ApronCut[], x: number, z: number, options: ApronOptions = APRON_OPTIONS): number => {
  const distance = distanceToCuts(cuts, x, z);
  const pushed = options.offset - distance + options.wander * wanderAt(x, z, options.noiseMetres);
  return smoothstep(0, options.band, pushed);
};

/**
 * The ground kind under a point, decided by the apron's own weight.
 *
 * The renderer draws a gravel apron over sand, and the footstep model wants a
 * `GroundKind` rather than a weight, so the midpoint decides. `dust` is what that
 * model calls the plateau's ground, and `SURFACE_FOR_GROUND` already maps it to
 * the sand surface, so the sound is the sand take either way.
 *
 * Typed as `GroundKind` on purpose. This once answered `"gravel" | "sand"` - a
 * list of words that is not the list `surfaceForGround` accepts - so every step
 * on the plateau threw from inside the step, the player moved 19 cm in two
 * seconds, and every test in the repository passed.
 */
export const groundKindForApron = (weight: number): GroundKind => (weight >= 0.5 ? "gravel" : "dust");
