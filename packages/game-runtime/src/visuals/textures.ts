/**
 * Deterministic procedural textures.
 *
 * Every field here is generated from a fixed hash at boot, so a capture never
 * changes between runs and no third-party texture needs a licence record. The
 * noise is periodic: each field tiles seamlessly, which is what keeps the
 * ground from showing a repeating grid at a distance.
 */
import { ADDRESS_REPEAT, PIXELFORMAT_RGBA8, Texture, type Application } from "playcanvas";

const fract = (value: number): number => value - Math.floor(value);
const mod = (value: number, period: number): number => ((value % period) + period) % period;

const hash = (x: number, y: number, seed: number): number => fract(Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453);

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

export type Sample = (u: number, v: number) => number;
export type Rgb = readonly [number, number, number];

export const sampleField = (size: number, sample: Sample): Float32Array => {
  const values = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      values[y * size + x] = sample(x / size, y / size);
    }
  }
  return values;
};

export const createTexture = (app: Application, size: number, pixels: Uint8ClampedArray): Texture => {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("2D canvas context unavailable");
  const image = context.createImageData(size, size);
  image.data.set(pixels);
  context.putImageData(image, 0, 0);
  const texture = new Texture(app.graphicsDevice, {
    width: size,
    height: size,
    format: PIXELFORMAT_RGBA8,
    mipmaps: true,
    // The plateau is seen at a grazing angle, and that is exactly the case a
    // trilinear filter cannot serve: without anisotropy the sand collapses to
    // its average colour a few metres out, which is why the ground read as one
    // flat plane past fifteen metres.
    anisotropy: 16,
    addressU: ADDRESS_REPEAT,
    addressV: ADDRESS_REPEAT,
  });
  texture.setSource(canvas);
  return texture;
};

const clampByte = (value: number): number => (value < 0 ? 0 : value > 255 ? 255 : Math.round(value));

/** Colour map: the height field modulates a base colour. */
export const colourTexture = (app: Application, size: number, heights: Float32Array, colour: (height: number, u: number, v: number) => Rgb): Texture => {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const height = heights[index] ?? 0;
      const [r, g, b] = colour(height, x / size, y / size);
      pixels[index * 4] = clampByte(r);
      pixels[index * 4 + 1] = clampByte(g);
      pixels[index * 4 + 2] = clampByte(b);
      pixels[index * 4 + 3] = 255;
    }
  }
  return createTexture(app, size, pixels);
};

/** Tangent-space normal map from a height field, using wrapped differences. */
export const normalTexture = (app: Application, size: number, heights: Float32Array, strength: number): Texture => {
  const pixels = new Uint8ClampedArray(size * size * 4);
  const at = (x: number, y: number): number => heights[mod(y, size) * size + mod(x, size)] ?? 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const length = Math.hypot(dx, dy, 1);
      const index = (y * size + x) * 4;
      pixels[index] = clampByte(((dx / length) * 0.5 + 0.5) * 255);
      pixels[index + 1] = clampByte(((dy / length) * 0.5 + 0.5) * 255);
      pixels[index + 2] = clampByte((1 / length) * 0.5 * 255 + 127.5);
      pixels[index + 3] = 255;
    }
  }
  return createTexture(app, size, pixels);
};

/** Flat greyscale map used where a material needs a uniform response. */
export const flatTexture = (app: Application, size: number, grey: number): Texture => {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let index = 0; index < size * size; index += 1) {
    pixels[index * 4] = grey;
    pixels[index * 4 + 1] = grey;
    pixels[index * 4 + 2] = grey;
    pixels[index * 4 + 3] = 255;
  }
  return createTexture(app, size, pixels);
};
