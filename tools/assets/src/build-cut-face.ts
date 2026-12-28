/**
 * Turns the library's bare rock face into the surface a trench is cut into.
 *
 * A cut face is one thing: a height field. Everything the eye reads on it — the
 * centimetre relief of the rock, the gouges the picker left, the dark in the
 * hollows — has to come from the same field, or the parts disagree and the
 * surface reads as a picture of stone instead of stone. So this tool builds one
 * height field and derives all three outputs from it:
 *
 *   - the normal map (Sobel over the field),
 *   - the ambient occlusion (horizon rays over the field),
 *   - the relief the runtime displaces the cut-face mesh with
 *     (`packages/game-runtime/src/visuals/cut-face-relief.ts`).
 *
 * The albedo is the library scan's own, untouched: the stone's colour is what
 * the camera recorded.
 *
 * Run: pnpm build:cut-face
 */
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import sharp from "sharp";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** The library asset this derives from, and the source height map it ships. */
const MATERIAL_PATH = resolve(REPO_ROOT, "assets/runtime/materials/rock_bedrock_face.glb");
const DISPLACEMENT_PATH = resolve(REPO_ROOT, "assets/source/polyhaven_tex_rock_face_03/rock_face_03_Displacement_1k.jpg");
const RELIEF_MODULE = resolve(REPO_ROOT, "packages/game-runtime/src/visuals/cut-face-relief.ts");

/** The texture is a 2.7 m square of rock: the size the lead measured the scan at. */
const TILE_METERS = 2.7;
const SIZE = 1024;
/** Metres between texels. */
const TEXEL = TILE_METERS / SIZE;
/**
 * Peak-to-peak relief of the rock itself. A dug face undulates 5-15 cm over a
 * metre or two; the scan's own spread is mapped onto that.
 */
const RELIEF_METERS = 0.2;
/** Grid the runtime displaces the mesh with, over the same tile. */
const RELIEF_GRID = 96;

const hash = (x: number, y: number, seed: number): number => {
  const value = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return value - Math.floor(value);
};

const smoothstep = (edge0: number, edge1: number, value: number): number => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/**
 * The height field, in metres, as the rock scan gives it.
 *
 * The scan is a flat photograph of a surface, so its absolute height means
 * nothing: what matters is its shape. The 1st and 99th percentiles are mapped
 * onto the relief range so a few dark pits do not flatten everything else.
 */
const scanHeights = async (): Promise<Float32Array> => {
  const { data } = await sharp(DISPLACEMENT_PATH)
    .greyscale()
    .resize(SIZE, SIZE, { fit: "fill", kernel: "lanczos3" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const sorted = Array.from(data).sort((a, b) => a - b);
  const low = sorted[Math.floor(sorted.length * 0.01)] ?? 0;
  const high = sorted[Math.floor(sorted.length * 0.99)] ?? 255;
  const span = Math.max(1, high - low);
  const heights = new Float32Array(SIZE * SIZE);
  for (let index = 0; index < heights.length; index += 1) {
    const normalised = Math.min(1, Math.max(0, ((data[index] ?? 0) - low) / span));
    heights[index] = (normalised - 0.5) * RELIEF_METERS;
  }
  return heights;
};

/**
 * The marks the tools left, added to the scan.
 *
 * A rock face on its own is geology. What makes it read as a hole somebody dug
 * is the working: the pick comes down in short blows that leave a gouge two to
 * four centimetres wide and five to ten millimetres deep, and the strokes run
 * together into lines where the arm swung. Both are centimetre-scale, which is
 * why they cannot be geometry at any sane vertex count: they live in the height
 * field and reach the frame through the normal map and the occlusion.
 */
const addToolMarks = (heights: Float32Array): void => {
  const at = (x: number, y: number): number => heights[y * SIZE + x] ?? 0;

  // Drag lines: the pick swinging along the face leaves shallow wandering
  // grooves every five to nine centimetres, with the spacing drifting.
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const u = x / SIZE;
      const v = y / SIZE;
      const wander =
        Math.sin(u * Math.PI * 2 * 1.7) * 0.045 +
        Math.sin(u * Math.PI * 2 * 4.3 + 1.7) * 0.018 +
        Math.sin(u * Math.PI * 2 * 9.1 + 3.3) * 0.007;
      // Eleven grooves to the tile is a stroke every fourteen centimetres,
      // which is what an arm swinging a pick actually leaves.
      const phase = (v + wander) * 11;
      const groove = Math.abs(phase - Math.round(phase));
      // 0 at the centre of a groove, 1 halfway between two of them.
      const across = smoothstep(0.0, 0.16, groove);
      const depth = 0.006 * (1 - across) * (0.6 + hash(Math.floor(x / 96), Math.floor(y / 3), 3.1) * 0.8);
      heights[y * SIZE + x] = (heights[y * SIZE + x] ?? 0) - depth;
    }
  }

  // Chisel gouges: short blows, six to fourteen centimetres long, two to four
  // centimetres wide, five to ten millimetres deep, all a little off horizontal
  // because the picker stood in one place and reached.
  const strokes = 520;
  for (let index = 0; index < strokes; index += 1) {
    const seed = index * 3.7 + 1;
    const cx = hash(index, 1, seed) * SIZE;
    const cy = hash(index, 2, seed) * SIZE;
    const lengthTexels = (0.06 + hash(index, 3, seed) * 0.08) / TEXEL;
    const widthTexels = (0.02 + hash(index, 4, seed) * 0.02) / TEXEL;
    const depth = 0.005 + hash(index, 5, seed) * 0.005;
    const angle = (hash(index, 6, seed) - 0.5) * 0.5;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const halfLength = lengthTexels / 2;
    const halfWidth = widthTexels / 2;
    const x0 = Math.max(0, Math.floor(cx - halfLength - halfWidth));
    const x1 = Math.min(SIZE - 1, Math.ceil(cx + halfLength + halfWidth));
    const y0 = Math.max(0, Math.floor(cy - halfLength - halfWidth));
    const y1 = Math.min(SIZE - 1, Math.ceil(cy + halfLength + halfWidth));
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const dx = x - cx;
        const dy = y - cy;
        const along = (dx * cos + dy * sin) / halfLength;
        const across = (-dx * sin + dy * cos) / halfWidth;
        const inside = (1 - along * along) * (1 - across * across);
        if (inside <= 0) continue;
        // A gouge is deepest at the leading end and shallows out: the blow bit,
        // the stroke lifted.
        const taper = 0.55 + 0.45 * (1 - along * along);
        heights[y * SIZE + x] = at(x, y) - depth * Math.sqrt(inside) * taper;
      }
    }
  }
};

/**
 * A separable blur, in texels.
 *
 * The scan's height map is a photograph of a surface and carries the camera's
 * grain with it. Left in, every texel becomes a facet and the stone reads as
 * sandpaper: the relief that matters is millimetres to centimetres, and the
 * grain is a fraction of a millimetre.
 */
const blur = (heights: Float32Array, sigma: number): Float32Array => {
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const weights: number[] = [];
  let total = 0;
  for (let offset = -radius; offset <= radius; offset += 1) {
    const weight = Math.exp(-(offset * offset) / (2 * sigma * sigma));
    weights.push(weight);
    total += weight;
  }
  const normalised = weights.map((weight) => weight / total);
  const clamp = (value: number): number => Math.min(SIZE - 1, Math.max(0, value));
  const horizontal = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      let sum = 0;
      for (let offset = -radius; offset <= radius; offset += 1) {
        sum += (heights[y * SIZE + clamp(x + offset)] ?? 0) * (normalised[offset + radius] ?? 0);
      }
      horizontal[y * SIZE + x] = sum;
    }
  }
  const out = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      let sum = 0;
      for (let offset = -radius; offset <= radius; offset += 1) {
        sum += (horizontal[clamp(y + offset) * SIZE + x] ?? 0) * (normalised[offset + radius] ?? 0);
      }
      out[y * SIZE + x] = sum;
    }
  }
  return out;
};

/** Normal map from the field, in the +Y-up tangent space glTF expects. */
const normalMap = (heights: Float32Array): Buffer => {
  const out = Buffer.alloc(SIZE * SIZE * 3);
  const at = (x: number, y: number): number => heights[Math.min(SIZE - 1, Math.max(0, y)) * SIZE + Math.min(SIZE - 1, Math.max(0, x))] ?? 0;
  // Slopes are taken at a little under their true value: a photograph of a
  // surface reads flat on a screen, and a physically exact normal makes the
  // grain out-shout the working.
  const exaggeration = 0.5;
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      // Image rows run down the picture; the tangent frame's V runs up it, so
      // the vertical slope is taken the other way round.
      const dx = ((at(x + 1, y) - at(x - 1, y)) / (2 * TEXEL)) * exaggeration;
      const dy = ((at(x, y - 1) - at(x, y + 1)) / (2 * TEXEL)) * exaggeration;
      const length = Math.hypot(dx, dy, 1);
      const index = (y * SIZE + x) * 3;
      out[index] = Math.round(((-dx / length) * 0.5 + 0.5) * 255);
      out[index + 1] = Math.round(((-dy / length) * 0.5 + 0.5) * 255);
      out[index + 2] = Math.round((1 / length * 0.5 + 0.5) * 255);
    }
  }
  return out;
};

/**
 * Ambient occlusion baked from the same field.
 *
 * Eight horizon rays per texel, twelve centimetres long: long enough to see the
 * far wall of a gouge, short enough that a broad undulation does not darken the
 * whole face. This is what gives the hollows their shadow when the sun is
 * behind the camera, which no directional light will do.
 */
const occlusionMap = (heights: Float32Array): Buffer => {
  const out = Buffer.alloc(SIZE * SIZE * 3);
  const steps = [1, 2, 3, 5, 8, 12, 18, 26, 36, 50, 70];
  const directions = 8;
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const origin = heights[y * SIZE + x] ?? 0;
      let occlusion = 0;
      for (let d = 0; d < directions; d += 1) {
        const angle = (d / directions) * Math.PI * 2;
        const sx = Math.cos(angle);
        const sy = Math.sin(angle);
        let horizon = 0;
        for (const step of steps) {
          const sampleX = Math.round(x + sx * step);
          const sampleY = Math.round(y + sy * step);
          if (sampleX < 0 || sampleX >= SIZE || sampleY < 0 || sampleY >= SIZE) break;
          const rise = (heights[sampleY * SIZE + sampleX] ?? 0) - origin;
          const slope = rise / (step * TEXEL);
          if (slope > horizon) horizon = slope;
        }
        occlusion += Math.min(1, Math.max(0, horizon / 3.2));
      }
      occlusion /= directions;
      const value = Math.round(Math.min(1, Math.max(0, 1 - occlusion * 0.85)) * 255);
      const index = (y * SIZE + x) * 3;
      out[index] = value;
      out[index + 1] = 255;
      out[index + 2] = 0;
    }
  }
  return out;
};

/** Box-filter the field down to the grid the runtime displaces with. */
const reliefGrid = (heights: Float32Array): number[] => {
  const cell = SIZE / RELIEF_GRID;
  const out: number[] = [];
  for (let row = 0; row < RELIEF_GRID; row += 1) {
    for (let column = 0; column < RELIEF_GRID; column += 1) {
      let sum = 0;
      let count = 0;
      for (let y = row * cell; y < (row + 1) * cell; y += 1) {
        for (let x = column * cell; x < (column + 1) * cell; x += 1) {
          sum += heights[Math.floor(y) * SIZE + Math.floor(x)] ?? 0;
          count += 1;
        }
      }
      // Row 0 is the top of the picture; the runtime wants v = 0 at the bottom
      // of the face, so the rows come out flipped.
      out[(RELIEF_GRID - 1 - row) * RELIEF_GRID + column] = sum / count;
    }
  }
  return out;
};

/** Compress an image's contrast around its own mean, per channel. */
const halveContrast = async (image: Buffer): Promise<Buffer> => {
  const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const count = info.width * info.height;
  const sums = [0, 0, 0];
  for (let index = 0; index < count; index += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      sums[channel] = (sums[channel] ?? 0) + (data[index * info.channels + channel] ?? 0);
    }
  }
  const means = sums.map((sum) => sum / count);
  const out = Buffer.alloc(count * 3);
  for (let index = 0; index < count; index += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      const mean = means[channel] ?? 128;
      // Compress towards the mean, and take a quarter off the brightness. The
      // mean is what the exposure trim then sets; the spread is what decides
      // whether the face reads as stone or as snow. Pulling the bright veins in
      // stops the highlights clipping at 255, which is what makes a wall look
      // burnt even when its average is right.
      const value = (mean + ((data[index * info.channels + channel] ?? 0) - mean) * 0.35) * 0.75;
      out[index * 3 + channel] = Math.round(Math.min(255, Math.max(0, value)));
    }
  }
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
};

const main = async (): Promise<void> => {
  const io = new NodeIO();
  const document = await io.read(MATERIAL_PATH);
  const material = document.getRoot().listMaterials()[0];
  if (material === undefined) throw new Error(`${MATERIAL_PATH}: no material`);
  const albedo = material.getBaseColorTexture();
  const ormTexture = material.getOcclusionTexture() ?? material.getMetallicRoughnessTexture();
  if (albedo === null || ormTexture === null) throw new Error(`${MATERIAL_PATH}: the material is missing its maps`);

  // The grain goes before the working arrives, so the pick marks are the
  // sharpest thing on the face instead of competing with the scan's noise.
  const heights = blur(await scanHeights(), 2.2);
  addToolMarks(heights);

  const shaded = blur(heights, 3.2);
  const normals = await sharp(normalMap(shaded), { raw: { width: SIZE, height: SIZE, channels: 3 } })
    .jpeg({ quality: 94 })
    .toBuffer();
  const occlusion = occlusionMap(shaded);

  // Roughness comes from the scan's own arm map; the occlusion channel is
  // replaced with the one baked off the height field, because the library's AO
  // was measured for a photograph, not for this relief.
  const existingOrm = ormTexture.getImage();
  const ormRaw = existingOrm === null
    ? Buffer.alloc(SIZE * SIZE * 3, 255)
    : await sharp(Buffer.from(existingOrm)).resize(SIZE, SIZE, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const orm = Buffer.alloc(SIZE * SIZE * 3);
  for (let index = 0; index < SIZE * SIZE; index += 1) {
    orm[index * 3] = occlusion[index * 3] ?? 255;
    // Roughness floor: the scan's own map leaves patches glossy enough to read
    // as polished granite. Dug limestone is matte everywhere, so nothing comes
    // back shinier than 0.78.
    orm[index * 3 + 1] = Math.max(200, ormRaw[index * 3 + 1] ?? 200);
    orm[index * 3 + 2] = 0;
  }
  const ormJpeg = await sharp(orm, { raw: { width: SIZE, height: SIZE, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();

  // The albedo is the library build's, already graded to the plateau's stone.
  // Its mineral veins arrive at photographic contrast, which on a wall this
  // size reads as marble; half the contrast around its own mean keeps the
  // streaks and loses the polish.
  const albedoImage = albedo.getImage();
  if (albedoImage !== null) {
      const softened = await halveContrast(Buffer.from(albedoImage));
    albedo.setImage(new Uint8Array(softened)).setMimeType("image/jpeg");
  }
  material.getNormalTexture()?.setImage(new Uint8Array(normals)).setMimeType("image/jpeg");
  ormTexture.setImage(new Uint8Array(ormJpeg)).setMimeType("image/jpeg");
  await io.write(MATERIAL_PATH, document);

  const grid = reliefGrid(heights);
  const body = grid.map((value) => value.toFixed(4)).join(",");
  writeFileSync(
    RELIEF_MODULE,
    `/**
 * The cut faces' relief, in metres, sampled from the library rock face.
 *
 * Generated by tools/assets/src/build-cut-face.ts from
 * assets/source/polyhaven_tex_rock_face_03/rock_face_03_Displacement_1k.jpg: one height
 * field drives the normal map, the baked occlusion and this grid, so the mesh
 * and the shading agree about where the stone is. Do not edit by hand.
 *
 * ${RELIEF_GRID} x ${RELIEF_GRID} samples over a ${TILE_METERS} m tile; row 0 is the
 * bottom of the face.
 */
export const CUT_FACE_TILE_METERS = ${TILE_METERS};
export const CUT_FACE_RELIEF_SIZE = ${RELIEF_GRID};
export const CUT_FACE_RELIEF: readonly number[] = [${body}];

/**
 * The same field, smoothed over about twelve centimetres.
 *
 * The mesh cannot carry a two-centimetre gouge at any vertex count worth
 * drawing, and pretending it can turns the face into a facet field. Geometry
 * takes the swell of the rock; the normal map and the baked occlusion take the
 * working. Both come from this one field, which is why they line up.
 */
export const cutFaceSwell = (u: number, v: number): number => {
  const offsets = [-2, -1, 0, 1, 2];
  let sum = 0;
  for (const dx of offsets) {
    for (const dy of offsets) {
      sum += cutFaceRelief(u + dx / CUT_FACE_RELIEF_SIZE, v + dy / CUT_FACE_RELIEF_SIZE);
    }
  }
  return sum / 25;
};

/** Bilinear sample of the relief, in metres, at (u, v) in tiles. */
export const cutFaceRelief = (u: number, v: number): number => {
  const wrap = (value: number): number => value - Math.floor(value);
  const x = wrap(u) * CUT_FACE_RELIEF_SIZE;
  const y = wrap(v) * CUT_FACE_RELIEF_SIZE;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const at = (column: number, row: number): number => {
    const c = (column + CUT_FACE_RELIEF_SIZE) % CUT_FACE_RELIEF_SIZE;
    const r = (row + CUT_FACE_RELIEF_SIZE) % CUT_FACE_RELIEF_SIZE;
    return CUT_FACE_RELIEF[r * CUT_FACE_RELIEF_SIZE + c] ?? 0;
  };
  const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx;
  const bottom = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx;
  return top * (1 - fy) + bottom * fy;
};
`,
  );

  const heightsArray = Array.from(grid);
  const min = Math.min(...heightsArray);
  const max = Math.max(...heightsArray);
  console.log(
    `cut face: normal + occlusion rebuilt from one height field; relief ${min.toFixed(3)}..${max.toFixed(3)} m over ${RELIEF_GRID}x${RELIEF_GRID}`,
  );
};

await main();
