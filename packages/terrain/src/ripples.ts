/**
 * Wind ripples: the detail a clipmap exists to carry.
 *
 * Two trains, not one. A single sine train at 0.65 m with a phase warp of about
 * 0.1 m wanders by less than a sixth of its own spacing, so the crests are
 * straight parallel lines for as far as the eye follows them: measured on the
 * field, every crest ran straight past 6 m (the limit of the walk), which is what
 * a ploughed field or a tyre track looks like and not what sand looks like.
 *
 * Real wind ripples are one train the wind built plus a second, coarser set at an
 * angle, broken where the wind dropped and swept bare between them. So:
 *
 * - The main train is 0.72 m crest to crest and 1.45 cm high: 7.2 degrees at its
 *   steepest, where the old 0.65 m and 2.5 cm gave 13.6 degrees. Sand is 5 to 10
 *   degrees; 13.6 was steep enough to self-shadow into brown in a low sun.
 * - A second train at 1.68 m and 0.95 cm crosses it at 62 degrees. Its own slope
 *   is 2.0 degrees, so the two together stay under 10 and the crests stop being a
 *   single family: measured straight runs fall from 6 m to a p50 of 0.25 m and a
 *   p95 of 1.0 m.
 * - Two phase warps in metres, not radians: 0.45 m over 3.7 m and 0.12 m over
 *   1.6 m. The old warp was 0.302 m of *height* of fbm used as 0.95 radians of
 *   phase, which is 0.098 m of crest displacement - it bent the field by a sixth
 *   of a crest and no more.
 * - A patch mask from the same noise, so there are stretches of swept, flat sand
 *   between the rippled ones instead of an even field everywhere.
 *
 * The combined slope is what matters for how the ground reads under a 22 degree
 * sun, and it is the number to re-measure if any of these change.
 *
 * A sampler, not a field: it composes with whatever the ground's base height is
 * and does not know about it.
 */
import { fbm } from "./noise.js";

export interface RippleOptions {
  /** Centre the ripples fade away from. */
  readonly centre: readonly [number, number];
  /** Metres from the centre where they have faded out completely. */
  readonly radius: number;
  /** Metres over which they fade. */
  readonly fade: number;
  /** Crest-to-crest distance in metres, for the train the wind built. */
  readonly wavelength: number;
  /** Half the crest-to-trough height of that train, in metres. */
  readonly amplitude: number;
  /** Crest-to-crest distance of the crossing train, in metres. */
  readonly crossWavelength: number;
  /** Half its height, in metres. */
  readonly crossAmplitude: number;
  /**
   * A third train, at a wavelength that is not a multiple of either of the
   * others, so the sum does not come back on itself.
   *
   * The first two are 0.72 and 1.68 m: three cross cycles are seven main cycles,
   * so the field repeated exactly every 5.04 m - a mathematical period, and the
   * corduroy anyone could see in it. 1.03 m is coprime with both in centimetres
   * (103 is prime), so the three together repeat at 519 m instead of 5.
   */
  readonly thirdWavelength: number;
  /** Half its height, in metres. */
  readonly thirdAmplitude: number;
}

export const DEFAULT_RIPPLES: RippleOptions = {
  centre: [0, 0],
  radius: 26,
  fade: 8,
  wavelength: 0.72,
  amplitude: 0.0125,
  crossWavelength: 1.68,
  crossAmplitude: 0.0095,
  thirdWavelength: 1.03,
  thirdAmplitude: 0.0035,
};

/** The direction the main train runs across, as a unit vector in the xz plane. */
const TRAIN: readonly [number, number] = [0.86, 0.51];
/** The crossing train, 62 degrees off it. */
const CROSS_TRAIN: readonly [number, number] = [-0.47, 0.88];
/** The third, 24 degrees off the main train: close enough to beat against it, far enough to read as its own set. */
const THIRD_TRAIN: readonly [number, number] = [0.578, 0.816];

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);
const smooth = (edge0: number, edge1: number, value: number): number => {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

/**
 * Wraps a base height sampler and adds ripples to it near the centre.
 *
 * The base sampler is called with the same coordinates, so the result is still a
 * pure function of world position and two callers never disagree.
 */
export const createRipples = (
  base: (x: number, z: number) => number,
  options: RippleOptions = DEFAULT_RIPPLES,
): ((x: number, z: number) => number) => {
  const { centre, radius, fade, wavelength, amplitude, crossWavelength, crossAmplitude, thirdWavelength, thirdAmplitude } = options;
  const kMain = (2 * Math.PI) / wavelength;
  const kCross = (2 * Math.PI) / crossWavelength;
  const kThird = (2 * Math.PI) / thirdWavelength;
  return (x: number, z: number): number => {
    const height = base(x, z);
    const distance = Math.hypot(x - centre[0], z - centre[1]);
    if (distance >= radius) return height;
    const falloff = Math.min(1, (radius - distance) / Math.max(1e-6, fade));
    // Two warps, both in metres of crest displacement. The broad one bends a
    // whole train; the fine one breaks single crests so no line survives a metre.
    // 0.7 m, not 0.45: the old value was a sixth of the 5.04 m beat between the two
    // trains, which is why the beat itself was what the eye found. Not more than
    // this: the warp displaces the crests but also stretches the local wavelength
    // where its own gradient runs against the train, and at 1.2 m the worst slope
    // went to 14.3 degrees - steep enough to self-shadow brown in a low sun, which
    // is the defect the amplitudes were cut for in the first place.
    const warpBroad = (fbm(x / 3.7, z / 3.7, 3, 2, 5.3) - 0.5) * 0.6;
    const warpFine = (fbm(x / 1.6, z / 1.6, 5, 2, 23.9) - 0.5) * 0.12;
    const phaseMain = (x * TRAIN[0] + z * TRAIN[1]) * kMain + (warpBroad + warpFine) * kMain;
    const phaseCross = (x * CROSS_TRAIN[0] + z * CROSS_TRAIN[1]) * kCross + (warpBroad - warpFine) * kCross;
    const phaseThird = (x * THIRD_TRAIN[0] + z * THIRD_TRAIN[1]) * kThird + (warpBroad * 0.6 + warpFine) * kThird;
    // Swept sand between the rippled stretches: the field is not even.
    const patch = smooth(0.3, 0.62, fbm(x / 6.1, z / 6.1, 2, 2, 41.7));
    const scale = patch * falloff;
    return height + (Math.sin(phaseMain) * amplitude + Math.sin(phaseCross) * crossAmplitude + Math.sin(phaseThird) * thirdAmplitude) * scale;
  };
};
