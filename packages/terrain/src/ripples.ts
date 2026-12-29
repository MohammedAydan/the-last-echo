/**
 * Wind ripples: the detail a clipmap exists to carry.
 *
 * 0.65 m crest to crest and 2.5 cm high, with the phase warped by the same noise
 * kernel the relief uses, so the crests wander instead of running as a clean
 * wave. They fade out with distance from the camp because nothing resolves them
 * far away: leaving them in would only alias into a moiré at grazing angles.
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
  /** Crest-to-crest distance in metres. */
  readonly wavelength: number;
  /** Half the crest-to-trough height, in metres. */
  readonly amplitude: number;
}

export const DEFAULT_RIPPLES: RippleOptions = {
  centre: [0, 0],
  radius: 26,
  fade: 8,
  wavelength: 0.65,
  amplitude: 0.025,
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
  return (x: number, z: number): number => {
    const height = base(x, z);
    const distance = Math.hypot(x - centre[0], z - centre[1]);
    if (distance >= radius) return height;
    const falloff = Math.min(1, (radius - distance) / Math.max(1e-6, fade));
    const warp = (fbm(x / 5.2, z / 5.2, 4, 2, 5.3) - 0.5) * 1.9;
    const phase = ((x * 0.86 + z * 0.51) * 2 * Math.PI) / wavelength + warp;
    return height + Math.sin(phase) * amplitude * falloff;
  };
};
