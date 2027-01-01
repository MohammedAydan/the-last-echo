/**
 * Wind ripples: the shape of the dune, not the grain on it.
 *
 * This used to be three fine trains - 0.72 m, 1.68 m and 1.03 m - and they were
 * a good answer to the wrong question. Measured on the title frame, the field's
 * 1.03 m third train sat 1.17 times from the sand texture's own 1.2 m tile, so
 * the two beat every 7.3 m, and the geometric corduroy was the pattern the eye
 * locked first: 1.03 m against 1.2 m is a ratio close enough to read as one
 * grid and far enough to beat slowly.
 *
 * The fine ripples belong in the normal map, where they cost no geometry and do
 * not alias at the clipmap's cell. What geometry is for is the thing a person
 * reads at ten metres: a broad wind undulation on the dune's own scale.
 *
 * So one train at 5.9 m and 1.8 cm, which is 1.1 degrees at its steepest, with
 * a crest displacement of a quarter wavelength and the same patch mask so there
 * are swept, flat stretches between the rippled ones. 5.9 m is chosen against
 * every scale the ground carries: 1.82x from the texture's 3.24 m sample, 1.83x
 * from the macro octave's 10.8 m, 4.9x from the 1.2 m tile and 18x from the
 * 0.324 m detail - every adjacent pair at least 1.8 apart, and no integer ratio
 * in the set, because 2:1 produces a harmonic and a harmonic reads as a pattern
 * just as a repeat does.
 */
import { fbm } from "./noise.js";

export interface RippleOptions {
  /** Centre the ripples fade away from. */
  readonly centre: readonly [number, number];
  /** Metres from the centre where they have faded out completely. */
  readonly radius: number;
  /** Metres over which they fade. */
  readonly fade: number;
  /** Crest-to-crest distance in metres of the dune's own undulation. */
  readonly wavelength: number;
  /** Half the crest-to-trough height of that train, in metres. */
  readonly amplitude: number;
}

export const DEFAULT_RIPPLES: RippleOptions = {
  centre: [0, 0],
  radius: 26,
  fade: 8,
  wavelength: 5.9,
  amplitude: 0.018,
};

/** The direction the main train runs across, as a unit vector in the xz plane. */
const TRAIN: readonly [number, number] = [0.86, 0.51];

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
  const { centre, radius, fade, wavelength, amplitude } = options;
  const k = (2 * Math.PI) / wavelength;
  return (x: number, z: number): number => {
    const height = base(x, z);
    const distance = Math.hypot(x - centre[0], z - centre[1]);
    if (distance >= radius) return height;
    const falloff = Math.min(1, (radius - distance) / Math.max(1e-6, fade));
    // A quarter wavelength of crest displacement over nine metres. Without it a
    // single train is parallel lines for as far as the eye follows, which is a
    // ploughed field; with it the crests wander and no line survives ten metres.
    const warp = (fbm(x / 9, z / 9, 3, 2, 5.3) - 0.5) * (wavelength / 4);
    const phase = (x * TRAIN[0] + z * TRAIN[1]) * k + warp * k;
    // Swept sand between the rippled stretches: the field is not even.
    const patch = smooth(0.3, 0.62, fbm(x / 6.1, z / 6.1, 2, 2, 41.7));
    return height + Math.sin(phase) * amplitude * patch * falloff;
  };
};

