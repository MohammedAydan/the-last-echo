/**
 * Deterministic periodic noise.
 *
 * Moved here from `packages/game-runtime/src/visuals/textures.ts`, unchanged.
 * It was trapped in a file that imports PlayCanvas for `createTexture`, so the
 * ground relief could not use it without dragging the engine along. The noise
 * itself never touched the engine: it is a hash and four lerps.
 *
 * The noise is periodic: a field tiles seamlessly at every octave, which is what
 * keeps the ground from showing a repeating grid at a distance.
 */

const fract = (value: number): number => value - Math.floor(value);
/** Wrapped modulo, the one the noise uses and the normal map needs too. */
export const mod = (value: number, period: number): number => ((value % period) + period) % period;

const hash = (x: number, y: number, seed: number): number =>
  fract(Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453);

/** Value noise on an integer lattice with a period, so the tile wraps. */
const periodicNoise = (x: number, y: number, period: number, seed: number): number => {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash(mod(x0, period), mod(y0, period), seed);
  const b = hash(mod(x0 + 1, period), mod(y0, period), seed);
  const c = hash(mod(x0, period), mod(y0 + 1, period), seed);
  const d = hash(mod(x0 + 1, period), mod(y0 + 1, period), seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
};

/** Fractal noise over u,v in [0,1); wraps at the tile edge on every octave. */
export const fbm = (u: number, v: number, baseFrequency: number, octaves: number, seed: number): number => {
  let value = 0;
  let amplitude = 1;
  let frequency = baseFrequency;
  let total = 0;
  for (let octave = 0; octave < octaves; octave += 1) {
    value += periodicNoise(u * frequency, v * frequency, frequency, seed + octave * 17) * amplitude;
    total += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return value / total;
};
