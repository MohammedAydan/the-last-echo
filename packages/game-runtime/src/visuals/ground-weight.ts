/**
 * The clearing's blend weight, baked so the material can sample it per pixel.
 *
 * The weight rides in the vertex colour's alpha today, so its resolution is the
 * clipmap's: 0.15 m under the player and 19.2 m at the horizon. A boundary four
 * to six metres wide is then a handful of vertices, and the mix stair-steps
 * along triangle edges instead of running as a gradient. Baking the same field
 * at a fixed world scale makes the boundary's fidelity stop depending on where
 * the viewer stands.
 *
 * Two conventions meet here, and they are why this is a file rather than a call
 * site. The field in `scene.ts` runs 1 in the middle of the clearing to 0
 * outside it; the shader's `setWeight` runs the other way, because
 * `mix(albedoSecond, albedoTexture, setWeight)` makes 1.0 the material's own
 * map, which is sand, and 0.0 the second set, which is dust. This bake takes the
 * shader's convention, so the caller passes the field inverted. The border then
 * comes out 1.0 by construction, because the box is wider than the clearing and
 * the field is 0 out there - and a border that is not 1.0 draws a ring around
 * the camp that reads as a lighting bug.
 *
 * Deterministic: the only inputs are the field, the centre, the box and the
 * size, so the same tree produces the same bytes and this can move to a build
 * step the way the far ground's tone tile did.
 */
import { ADDRESS_CLAMP_TO_EDGE, type Application, type Texture } from "playcanvas";
import { createTexture } from "./textures.js";

export interface GroundWeightOptions {
  /** Centre of the box, in world metres. The camp. */
  readonly centre: readonly [number, number];
  /** Side of the box, in world metres. */
  readonly metres: number;
  /** Texels across. 256 over 64 m is 0.25 m per texel. */
  readonly size?: number;
}

/** A box wider than the clearing, so its border is open sand by construction. */
export const GROUND_WEIGHT_METRES = 64;
export const GROUND_WEIGHT_SIZE = 256;

/**
 * The texels, as bytes, before they become a texture.
 *
 * `weight` returns the shader's `setWeight`: 1 is the material's own map, 0 the
 * second set. Sampled at texel centres, so the bake does not depend on which
 * corner a texel is counted from.
 */
export const groundWeightValues = (
  weight: (x: number, z: number) => number,
  options: GroundWeightOptions,
): Uint8Array => {
  const size = options.size ?? GROUND_WEIGHT_SIZE;
  const metres = options.metres;
  const values = new Uint8Array(size * size);
  const x0 = options.centre[0] - metres / 2;
  const z0 = options.centre[1] - metres / 2;
  for (let j = 0; j < size; j += 1) {
    const z = z0 + ((j + 0.5) / size) * metres;
    for (let i = 0; i < size; i += 1) {
      const x = x0 + ((i + 0.5) / size) * metres;
      const value = weight(x, z);
      values[j * size + i] = Math.round(Math.min(1, Math.max(0, value)) * 255);
    }
  }
  return values;
};

/**
 * The same texels as a texture, clamped at the edges: outside the box the ground
 * is open sand, which is the border value, so a sample that runs off the edge
 * must not read a wrapped texel or a black one.
 */
/**
 * The texels as RGBA, with one channel per blend the ground material runs.
 *
 * R and A are the clearing, unchanged: the shader reads `.a` and the red is
 * there so the texture still looks like itself if anyone inspects it. G is the
 * apron - gravel against the plateau's sand - and it is stored as SAND-ness,
 * not gravel-ness, so every channel of this texture runs the same way as the
 * shader's `setWeight`: 1 is the material's own map (the ripples) and 0 is the
 * second set. A channel that ran the other way would be a sign error waiting
 * for the first person to copy the sample.
 *
 * Separate from the texture so it can be tested without a canvas.
 */
export const groundWeightPixels = (
  weight: (x: number, z: number) => number,
  options: GroundWeightOptions,
  apron?: (x: number, z: number) => number,
): Uint8ClampedArray => {
  const size = options.size ?? GROUND_WEIGHT_SIZE;
  const values = groundWeightValues(weight, options);
  const metres = options.metres;
  const x0 = options.centre[0] - metres / 2;
  const z0 = options.centre[1] - metres / 2;
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let j = 0; j < size; j += 1) {
    const z = z0 + ((j + 0.5) / size) * metres;
    for (let i = 0; i < size; i += 1) {
      const x = x0 + ((i + 0.5) / size) * metres;
      const index = j * size + i;
      const clearing = values[index] as number;
      const gravel = apron === undefined ? 0 : Math.min(1, Math.max(0, apron(x, z)));
      const offset = index * 4;
      pixels[offset] = clearing;
      pixels[offset + 1] = Math.round((1 - gravel) * 255);
      pixels[offset + 2] = 0;
      pixels[offset + 3] = clearing;
    }
  }
  return pixels;
};

export const groundWeightTexture = (
  app: Application,
  weight: (x: number, z: number) => number,
  options: GroundWeightOptions,
  apron?: (x: number, z: number) => number,
): Texture => {
  const size = options.size ?? GROUND_WEIGHT_SIZE;
  // No mip chain, and this is the whole reason the option exists.
  //
  // A mip chain averages the image, so the smallest mip of this map is the
  // average weight of the 64 m box: the clearing is a 16 m radius inside it, so
  // the 1x1 mip reads about 0.80, meaning "twenty percent dust" as a constant.
  // Every pixel whose uv derivative is large enough to reach that mip - which is
  // every distant ground pixel, at a grazing angle, whatever the clamp does to
  // the address - then mixes twenty percent of the second set in. Clamp-to-edge
  // does not save it, because the averaging happens in the mip, not at the edge.
  //
  // That is invisible while the second set is the same sand: the mix is sand with
  // sand, which is the two percent the high-pass measurement found. It stops
  // being invisible the moment the slot carries a different material, and then it
  // is a neutral darkening of the whole far ground - which is exactly what a
  // matched-base pair showed, and why the field's own values (all 1.0 out there)
  // never explained it.
  const texture = createTexture(app, size, groundWeightPixels(weight, options, apron), { mipmaps: false });
  texture.addressU = ADDRESS_CLAMP_TO_EDGE;
  texture.addressV = ADDRESS_CLAMP_TO_EDGE;
  return texture;
};
