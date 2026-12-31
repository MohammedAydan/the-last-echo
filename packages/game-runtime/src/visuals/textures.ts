/**
 * Deterministic procedural textures.
 *
 * Every field here is generated from a fixed hash at boot, so a capture never
 * changes between runs and no third-party texture needs a licence record. The
 * noise is periodic: each field tiles seamlessly, which is what keeps the
 * ground from showing a repeating grid at a distance.
 */
import { ADDRESS_REPEAT, PIXELFORMAT_RGBA8, Texture, type Application } from "playcanvas";
import { mod } from "@echo/terrain";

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

/**
 * The two sampler settings that cost the device at upload, and the switches that
 * take them away.
 *
 * Anisotropy 16 is here for the ground at a grazing angle, and mipmaps are here
 * because without them sand at distance is noise. Both are also work the driver
 * does the first time a texture is used, and on a software rasteriser the boot
 * spends seconds in them. These are measurement switches, not a look: a capture
 * runs with neither, one, or both off and the frames say what each costs.
 */
export const textureSampling = (): { anisotropy: number; mipmaps: boolean; jsMips: boolean } => {
  const params = typeof window === "undefined" ? null : new URLSearchParams(window.location.search);
  const anisotropy = Number(params?.get("aniso") ?? 16);
  const mipmaps = params?.get("mipmaps") !== "0";
  const jsMips = params?.get("mips") === "js";
  const resolved = { anisotropy: Number.isFinite(anisotropy) ? anisotropy : 16, mipmaps, jsMips };
  (globalThis as { __ECHO_TEXTURE_SAMPLING__?: unknown }).__ECHO_TEXTURE_SAMPLING__ = resolved;
  return resolved;
};

/** The canvas a texture level is uploaded from. */
const canvasOf = (size: number, pixels: Uint8ClampedArray): HTMLCanvasElement => {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("2D canvas context unavailable");
  const image = context.createImageData(size, size);
  image.data.set(pixels);
  context.putImageData(image, 0, 0);
  return canvas;
};

/**
 * One level down, by a box filter: four texels in, one out, per channel.
 *
 * This is the chain the driver would build anyway, built here instead. Measured
 * at nine milliseconds for the whole library, against a boot that spends seconds
 * in the driver's own generation.
 */
export const boxMip = (source: Uint8ClampedArray, size: number): Uint8ClampedArray => {
  const half = size >> 1;
  const out = new Uint8ClampedArray(half * half * 4);
  for (let y = 0; y < half; y += 1) {
    for (let x = 0; x < half; x += 1) {
      const top = (y * 2) * size + x * 2;
      const bottom = (y * 2 + 1) * size + x * 2;
      for (let channel = 0; channel < 4; channel += 1) {
        out[(y * half + x) * 4 + channel] =
          ((source[top * 4 + channel] as number) +
            (source[(top + 1) * 4 + channel] as number) +
            (source[bottom * 4 + channel] as number) +
            (source[(bottom + 1) * 4 + channel] as number)) / 4;
      }
    }
  }
  return out;
};

export const createTexture = (app: Application, size: number, pixels: Uint8ClampedArray): Texture => {
  const sampling = textureSampling();
  const texture = new Texture(app.graphicsDevice, {
    width: size,
    height: size,
    format: PIXELFORMAT_RGBA8,
    // The flag stays on even when the chain is built here: the engine only walks
    // past level 0 when it is set, and it only skips its own generation when the
    // levels are already there. Both together is the whole trick - `mipmaps:
    // false` with sources supplied uploads level 0 and silently drops the rest.
    mipmaps: sampling.mipmaps,
    // The plateau is seen at a grazing angle, and that is exactly the case a
    // trilinear filter cannot serve: without anisotropy the sand collapses to
    // its average colour a few metres out, which is why the ground read as one
    // flat plane past fifteen metres.
    anisotropy: sampling.anisotropy,
    addressU: ADDRESS_REPEAT,
    addressV: ADDRESS_REPEAT,
  });
  texture.setSource(canvasOf(size, pixels), 0);
  if (sampling.jsMips) {
    let level = 0;
    let levelSize = size;
    let levelPixels = pixels;
    while (levelSize > 1) {
      level += 1;
      levelPixels = boxMip(levelPixels, levelSize);
      levelSize = levelSize >> 1;
      texture.setSource(canvasOf(levelSize, levelPixels), level);
    }
  }
  return texture;
};

const clampByte = (value: number): number => (value < 0 ? 0 : value > 255 ? 255 : Math.round(value));

/**
 * Colour map: the height field modulates a base colour, and the surface's own
 * cavities darken it.
 *
 * The cavity term is what a grain's shadow actually is: a texel sitting below
 * the grains around it. Without it a generated surface is a print of a colour
 * and reads as flat however much noise went into it, because every millimetre of
 * it reflects the same amount of light. It is baked into the albedo rather than
 * carried as an AO map on purpose: an AO map costs a texture per surface and a
 * sample per pixel to darken what the albedo can darken for nothing, and
 * PlayCanvas multiplies AO into indirect light only, which leaves a cavity in
 * full sun undarkened.
 */
export const colourTexture = (
  app: Application,
  size: number,
  heights: Float32Array,
  colour: (height: number, u: number, v: number) => Rgb,
  cavity?: Float32Array,
  cavityStrength = 0.35,
): Texture => {
  const pixels = new Uint8ClampedArray(size * size * 4);
  // The cavity field is normalised against its own maximum so the strength is a
  // fraction of the darkest pit this surface has, not of an arbitrary height.
  let peak = 0;
  if (cavity !== undefined) for (let index = 0; index < cavity.length; index += 1) peak = Math.max(peak, cavity[index] ?? 0);
  const scale = peak > 0 ? cavityStrength / peak : 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const height = heights[index] ?? 0;
      const [r, g, b] = colour(height, x / size, y / size);
      const shade = cavity === undefined ? 1 : 1 - Math.min(1, (cavity[index] ?? 0) * scale);
      pixels[index * 4] = clampByte(r * shade);
      pixels[index * 4 + 1] = clampByte(g * shade);
      pixels[index * 4 + 2] = clampByte(b * shade);
      pixels[index * 4 + 3] = 255;
    }
  }
  return createTexture(app, size, pixels);
};

/**
 * Tangent-space normal map from a height field, using wrapped differences.
 *
 * The tilt is specified as an **angle**, not a multiplier on the raw gradient,
 * because the raw gradient's size is a property of the field's numbers rather
 * than of the surface. The previous version multiplied the per-texel difference
 * by a constant and normalised: the differences between neighbouring texels of
 * a smooth field are a few thousandths, so every map it produced was within a
 * couple of degrees of flat, and a normal map that flat catches no light at all.
 * Here the gradient field is scaled so that its 95th percentile sits at
 * `tiltDegrees`, which makes the number in the descriptor mean something a
 * person can check: sand at 26 degrees is sand, at 2 degrees it is paper.
 *
 * Alpha is left opaque. It was carrying the gloss map for a while, because the
 * normal decode reads xyz only and a free channel is a free channel - but these
 * textures are built into a 2D canvas, and a canvas stores its pixels
 * premultiplied. Writing a gloss of 0.08 into alpha makes the browser divide the
 * colour by it on the way back out, and an eight-bit normal's x and y come back
 * quantised to about ten levels: the relief would have been quietly noisier the
 * flatter the surface was, which is the opposite of what a normal map is for.
 * The gloss gets its own small map instead.
 */
export const normalTexture = (
  app: Application,
  size: number,
  heights: Float32Array,
  tiltDegrees: number,
): Texture => {
  const pixels = new Uint8ClampedArray(size * size * 4);
  const at = (x: number, y: number): number => heights[mod(y, size) * size + mod(x, size)] ?? 0;
  const rawX = new Float32Array(size * size);
  const rawY = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      rawX[index] = at(x + 1, y) - at(x - 1, y);
      rawY[index] = at(x, y + 1) - at(x, y - 1);
    }
  }
  // 95th percentile of the gradient magnitude: the steep face of the surface,
  // ignoring the few outliers a single stray texel would otherwise set.
  const magnitudes = new Float32Array(size * size);
  for (let index = 0; index < magnitudes.length; index += 1) {
    magnitudes[index] = Math.hypot(rawX[index] ?? 0, rawY[index] ?? 0);
  }
  const sorted = Array.from(magnitudes).sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
  const target = Math.tan((Math.min(75, Math.max(0, tiltDegrees)) * Math.PI) / 180);
  const scale = p95 > 0 ? target / p95 : 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const dx = (rawX[index] ?? 0) * scale;
      const dy = (rawY[index] ?? 0) * scale;
      const length = Math.hypot(dx, dy, 1);
      pixels[index * 4] = clampByte(((dx / length) * 0.5 + 0.5) * 255);
      pixels[index * 4 + 1] = clampByte(((dy / length) * 0.5 + 0.5) * 255);
      pixels[index * 4 + 2] = clampByte(((1 / length) * 0.5 + 0.5) * 255);
      pixels[index * 4 + 3] = 255;
    }
  }
  return createTexture(app, size, pixels);
};

/**
 * The gloss map, as its own texture.
 *
 * Small on purpose: roughness varies over centimetres, not millimetres, so 128
 * pixels over the same tile as the colour carries every bit of the variation the
 * eye can see, and costs 64 KB instead of the 1 MB a full-size copy would. The
 * value goes into all three channels so the material's channel selector cannot
 * read the wrong byte, and alpha stays 255 so the canvas never premultiplies.
 */
export const glossTexture = (app: Application, size: number, gloss: Float32Array): Texture => {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let index = 0; index < size * size; index += 1) {
    const value = clampByte((gloss[index] ?? 0) * 255);
    pixels[index * 4] = value;
    pixels[index * 4 + 1] = value;
    pixels[index * 4 + 2] = value;
    pixels[index * 4 + 3] = 255;
  }
  return createTexture(app, size, pixels);
};

/** A shared detail normal: the grain or fibre a surface needs at arm's length. */
export const detailNormalTexture = (app: Application, size: number, field: Sample, tiltDegrees: number): Texture =>
  normalTexture(app, size, sampleField(size, field), tiltDegrees);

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
