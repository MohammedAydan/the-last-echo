/**
 * Builds the recorder — `prop.recorder.case` — and the leather it is made from.
 *
 * The recorder is the object the game runs through: the player holds it, it
 * records, the puzzles are solved by what it recorded. It is authored here
 * rather than licensed, and it is reproducible: `pnpm build:recorder`.
 *
 * Contract, like every other prop: Y-up, metres, footprint centred on x/z, base
 * at y = 0, textures embedded, box collider beside it.
 */
import { Document, NodeIO, type Material } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const REGISTRY_PATH = resolve(REPO_ROOT, "assets/manifests/asset-registry.json");
const CATALOG_PATH = resolve(REPO_ROOT, "assets/manifests/asset-catalog.json");
const CSV_PATH = resolve(REPO_ROOT, "assets/licenses/ASSET_LICENSES.csv");

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

type Vec3 = [number, number, number];

interface Mesh {
  positions: number[];
  uvs: number[];
  indices: number[];
}

const mesh = (): Mesh => ({ positions: [], uvs: [], indices: [] });

/* ------------------------------------------------------------------- noise */

/** Periodic value noise: the lattice wraps, so every map tiles. */
const noise = (size: number, lattice: number, seed: number): Float32Array => {
  const out = new Float32Array(size * size);
  const hash = (x: number, y: number): number => {
    const n = Math.sin(((x % lattice) + lattice) % lattice * 127.1 + (((y % lattice) + lattice) % lattice) * 311.7 + seed * 74.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const fade = (t: number): number => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const fx = (x / size) * lattice;
      const fy = (y / size) * lattice;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fade(fx - x0);
      const ty = fade(fy - y0);
      const a = hash(x0, y0);
      const b = hash(x0 + 1, y0);
      const c = hash(x0, y0 + 1);
      const d = hash(x0 + 1, y0 + 1);
      out[y * size + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    }
  }
  return out;
};

const fbm = (size: number, lattice: number, octaves: number, seed: number): Float32Array => {
  const out = new Float32Array(size * size);
  let amplitude = 1;
  let total = 0;
  for (let octave = 0; octave < octaves; octave += 1) {
    const layer = noise(size, lattice * Math.pow(2, octave), seed + octave * 17);
    for (let index = 0; index < out.length; index += 1) out[index] = (out[index] ?? 0) + (layer[index] ?? 0) * amplitude;
    total += amplitude;
    amplitude *= 0.5;
  }
  for (let index = 0; index < out.length; index += 1) out[index] = (out[index] ?? 0) / total;
  return out;
};

/** Ridged noise: creases rather than blobs, which is what a hide looks like. */
const ridged = (size: number, lattice: number, octaves: number, seed: number): Float32Array => {
  const out = fbm(size, lattice, octaves, seed);
  for (let index = 0; index < out.length; index += 1) out[index] = 1 - Math.abs((out[index] ?? 0) * 2 - 1);
  return out;
};

const normalFromHeight = (height: Float32Array, size: number, strength: number): Buffer => {
  const pixels = Buffer.alloc(size * size * 3);
  const at = (x: number, y: number): number => height[(((y % size) + size) % size) * size + (((x % size) + size) % size)] ?? 0.5;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1;
      const length = Math.hypot(nx, ny, nz);
      const index = (y * size + x) * 3;
      pixels[index] = Math.round(((nx / length) * 0.5 + 0.5) * 255);
      pixels[index + 1] = Math.round(((ny / length) * 0.5 + 0.5) * 255);
      pixels[index + 2] = Math.round(((nz / length) * 0.5 + 0.5) * 255);
    }
  }
  return pixels;
};

/* ----------------------------------------------------------------- leather */

interface MaterialImages {
  readonly base: Uint8Array;
  readonly normal: Uint8Array;
  readonly orm: Uint8Array;
}

interface LeatherOptions {
  readonly size: number;
  /** Base hide colour, linear-ish 0..1. */
  readonly colour: readonly [number, number, number];
  /** How much rubbed-through scuffing the hide carries. */
  readonly scuff: number;
  /** Roughness of the untouched hide; scuffs polish it down. */
  readonly roughness: number;
  readonly seed: number;
}

/**
 * Leather, generated rather than borrowed. A hide is a fine pebble grain over
 * broad soft folds, not long streaks: the grain is high-frequency fbm and the
 * folds are low-frequency ridged noise at low amplitude, so the surface reads
 * as skin at arm's length instead of as varnished wood. Scuffing lifts the
 * colour and drops the roughness where something rubs.
 */
const leatherMaterial = async (options: LeatherOptions): Promise<MaterialImages> => {
  const { size, colour, scuff: scuffAmount, roughness, seed } = options;
  const folds = ridged(size, 12, 3, seed + 3);
  const pebble = fbm(size, 220, 2, seed + 11);
  const pores = fbm(size, 420, 1, seed + 23);
  const mottle = fbm(size, 9, 3, seed + 29);
  const scuffs = ridged(size, 9, 2, seed + 71);

  const height = new Float32Array(size * size);
  for (let index = 0; index < height.length; index += 1) {
    height[index] =
      (folds[index] ?? 0.5) * 0.4 + (pebble[index] ?? 0.5) * 0.45 + (pores[index] ?? 0.5) * 0.15;
  }

  const base = Buffer.alloc(size * size * 3);
  const orm = Buffer.alloc(size * size * 3);
  for (let index = 0; index < size * size; index += 1) {
    const relief = height[index] ?? 0.5;
    const shade = 0.88 + ((mottle[index] ?? 0.5) - 0.5) * 0.24 + ((pebble[index] ?? 0.5) - 0.5) * 0.22;
    const scuff = Math.max(0, ((scuffs[index] ?? 0.5) - 0.74) / 0.26) * scuffAmount;
    const lift = 1 + (relief - 0.5) * 0.22;
    base[index * 3] = Math.round(Math.min(1, colour[0] * shade * lift + scuff * 0.3) * 255);
    base[index * 3 + 1] = Math.round(Math.min(1, colour[1] * shade * lift + scuff * 0.25) * 255);
    base[index * 3 + 2] = Math.round(Math.min(1, colour[2] * shade * lift + scuff * 0.2) * 255);
    // Crevices hold dirt and stay matte; rubbed patches are smoother.
    const value = Math.min(1, Math.max(0.2, roughness + (0.5 - relief) * 0.2 - scuff * 0.35));
    orm[index * 3] = 255;
    orm[index * 3 + 1] = Math.round(value * 255);
    orm[index * 3 + 2] = 0;
  }

  const encode = async (pixels: Buffer, channels: 1 | 3): Promise<Uint8Array> => {
    const buffer = await sharp(pixels, { raw: { width: size, height: size, channels } }).jpeg({ quality: 94 }).toBuffer();
    return new Uint8Array(buffer);
  };
  return {
    base: await encode(base, 3),
    normal: await encode(normalFromHeight(height, size, 1.7), 3),
    orm: await encode(orm, 3),
  };
};

/* ---------------------------------------------------------------- geometry */

const addFaceNormals = (part: Mesh): Float32Array => {
  const normals = new Float32Array(part.positions.length);
  const add = (target: Float32Array, at: number, v: Vec3): void => {
    target[at] = (target[at] ?? 0) + v[0];
    target[at + 1] = (target[at + 1] ?? 0) + v[1];
    target[at + 2] = (target[at + 2] ?? 0) + v[2];
  };
  for (let i = 0; i < part.indices.length; i += 3) {
    const [a, b, c] = [part.indices[i]!, part.indices[i + 1]!, part.indices[i + 2]!];
    const pa: Vec3 = [part.positions[a * 3]!, part.positions[a * 3 + 1]!, part.positions[a * 3 + 2]!];
    const pb: Vec3 = [part.positions[b * 3]!, part.positions[b * 3 + 1]!, part.positions[b * 3 + 2]!];
    const pc: Vec3 = [part.positions[c * 3]!, part.positions[c * 3 + 1]!, part.positions[c * 3 + 2]!];
    const u: Vec3 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const v: Vec3 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    add(normals, a * 3, n);
    add(normals, b * 3, n);
    add(normals, c * 3, n);
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!);
    if (length < 1e-6) {
      normals[i] = 0;
      normals[i + 1] = 1;
      normals[i + 2] = 0;
      continue;
    }
    normals[i] = normals[i]! / length;
    normals[i + 1] = normals[i + 1]! / length;
    normals[i + 2] = normals[i + 2]! / length;
  }
  return normals;
};

/** A box between two points, with `width` on the right axis and `depth` on up. */
const strut = (target: Mesh, from: Vec3, to: Vec3, width: number, depth: number): void => {
  const dir: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const length = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const d: Vec3 = [dir[0] / length, dir[1] / length, dir[2] / length];
  const helper: Vec3 = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const right: Vec3 = [
    d[1] * helper[2] - d[2] * helper[1],
    d[2] * helper[0] - d[0] * helper[2],
    d[0] * helper[1] - d[1] * helper[0],
  ];
  const rl = Math.hypot(right[0], right[1], right[2]) || 1;
  const r: Vec3 = [right[0] / rl, right[1] / rl, right[2] / rl];
  const u: Vec3 = [d[1] * r[2] - d[2] * r[1], d[2] * r[0] - d[0] * r[2], d[0] * r[1] - d[1] * r[0]];
  const centre: Vec3 = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2];
  const base = target.positions.length / 3;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const along = (sx * length) / 2;
        const across = (sy * width) / 2;
        const thick = (sz * depth) / 2;
        target.positions.push(
          centre[0]! + d[0]! * along + r[0]! * across + u[0]! * thick,
          centre[1]! + d[1]! * along + r[1]! * across + u[1]! * thick,
          centre[2]! + d[2]! * along + r[2]! * across + u[2]! * thick,
        );
        target.uvs.push((along + across) * 3.2, (thick + along) * 3.2);
      }
    }
  }
  const faces = [
    0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1,
    2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3,
  ];
  for (const offset of faces) target.indices.push(base + offset);
};

/** Box centred on (x, y, z) with size (x, y, z). */
const box = (target: Mesh, centre: Vec3, size: Vec3): void => {
  strut(
    target,
    [centre[0] - size[0] / 2, centre[1], centre[2]],
    [centre[0] + size[0] / 2, centre[1], centre[2]],
    size[2],
    size[1],
  );
};

const cylinder = (target: Mesh, centre: Vec3, radius: number, height: number, sides: number): void => {
  const base = target.positions.length / 3;
  for (let side = 0; side <= sides; side += 1) {
    const angle = (side / sides) * Math.PI * 2;
    const x = centre[0] + Math.cos(angle) * radius;
    const z = centre[2] + Math.sin(angle) * radius;
    target.positions.push(x, centre[1], z, x, centre[1] + height, z);
    target.uvs.push(side / sides, 0, side / sides, 1);
  }
  for (let side = 0; side < sides; side += 1) {
    const a = base + side * 2;
    target.indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const bottom = target.positions.length / 3;
  target.positions.push(centre[0], centre[1], centre[2]);
  target.uvs.push(0.5, 0.5);
  const top = target.positions.length / 3;
  target.positions.push(centre[0], centre[1] + height, centre[2]);
  target.uvs.push(0.5, 0.5);
  for (let side = 0; side < sides; side += 1) {
    const a = base + side * 2;
    const b = base + ((side + 1) % sides) * 2;
    target.indices.push(bottom, b, a, top, a + 1, b + 1);
  }
};

/* --------------------------------------------------------------- recorder */

const HALF_X = 0.15;
const HALF_Z = 0.11;
const LID_Y = 0.046;
const TOP_Y = 0.092;

/**
 * The recorder. Two shells with a real parting line and a lip on the lid,
 * wrapped corner caps that sit inside the silhouette, a grille that takes a
 * third of the front face with depth behind it, and a handle on pins that has
 * been carried.
 */
const recorder = (): {
  leather: Mesh;
  leatherWorn: Mesh;
  brass: Mesh;
  brassWorn: Mesh;
  dark: Mesh;
} => {
  const leather = mesh();
  const leatherWorn = mesh();
  const brass = mesh();
  const brassWorn = mesh();
  const dark = mesh();

  // Base, inset 2 mm all round so the lid reads as a lid that comes off.
  box(leather, [0, LID_Y / 2, 0], [HALF_X * 2 - 0.0024, LID_Y, HALF_Z * 2 - 0.0024]);
  const lidHeight = TOP_Y - LID_Y - 0.002;
  const lidMidY = LID_Y + 0.001 + lidHeight / 2;
  const lidZFront = HALF_Z + 0.0012;
  const plateThickness = 0.007;
  // Lid: full size plus a lip that overhangs the base. The front is a separate
  // plate so the grille can be an opening with something behind it.
  box(leather, [0, lidMidY, -(plateThickness / 2)], [HALF_X * 2 + 0.003, lidHeight, (lidZFront - plateThickness) * 2]);
  // Parting line: a dark shadow line all the way round, under the lid lip.
  box(dark, [0, LID_Y, 0], [HALF_X * 2 - 0.001, 0.0014, HALF_Z * 2 - 0.001]);

  // Corner caps: two plates per corner, flush with the faces they cover, so
  // they wrap the corner instead of sticking out past it. The front pair is
  // the worn brass — that is where a hand takes hold of the case.
  const capLength = 0.035;
  const capThickness = 0.0025;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const target = sz > 0 ? brassWorn : brass;
      const x = sx * HALF_X;
      const z = sz * HALF_Z;
      for (const [y0, y1] of [[0.001, LID_Y - 0.002], [LID_Y + 0.004, TOP_Y - 0.002]] as const) {
        const height = y1 - y0;
        const midY = y0 + height / 2;
        box(target, [x - sx * (capLength / 2), midY, z - (sz * capThickness) / 2], [capLength, height, capThickness]);
        box(target, [x - sx * (capThickness / 2), midY, z - (sz * capLength) / 2], [capThickness, height, capLength]);
      }
    }
  }

  // Speaker grille: an opening a third of the front face wide, a dark cavity
  // twelve millimetres behind it, and brass bars standing in front of that
  // cavity, so the grille has depth instead of being a painted panel.
  const grilleWidth = 0.2;
  const grilleHeight = 0.04;
  const grilleCentreX = -0.035;
  const grilleCentreY = lidMidY;
  const faceZ = lidZFront;
  const grilleLeft = grilleCentreX - grilleWidth / 2;
  const grilleRight = grilleCentreX + grilleWidth / 2;
  const grilleBottom = grilleCentreY - grilleHeight / 2;
  const grilleTop = grilleCentreY + grilleHeight / 2;
  const plateMid = faceZ - plateThickness / 2;
  const lidLeft = -HALF_X - 0.0012;
  const lidRight = HALF_X + 0.0012;
  const lidBottom = LID_Y + 0.001;
  const lidTop = LID_Y + 0.001 + lidHeight;
  box(leather, [(lidLeft + grilleLeft) / 2, lidMidY, plateMid], [grilleLeft - lidLeft, lidHeight, plateThickness]);
  box(leather, [(grilleRight + lidRight) / 2, lidMidY, plateMid], [lidRight - grilleRight, lidHeight, plateThickness]);
  box(leather, [grilleCentreX, (grilleBottom + lidBottom) / 2, plateMid], [grilleWidth, grilleBottom - lidBottom, plateThickness]);
  box(leather, [grilleCentreX, (grilleTop + lidTop) / 2, plateMid], [grilleWidth, lidTop - grilleTop, plateThickness]);
  // Cavity, well behind the bars.
  box(dark, [grilleCentreX, grilleCentreY, faceZ - plateThickness - 0.022], [grilleWidth, grilleHeight, 0.02]);
  // Bars: six of them, standing in front of the cavity and behind the face.
  for (let slot = 0; slot < 6; slot += 1) {
    const y = grilleBottom + 0.0032 + slot * 0.0067;
    box(brass, [grilleCentreX, y, faceZ - plateThickness - 0.003], [grilleWidth - 0.002, 0.0035, 0.005]);
  }
  // One bezel around the opening, standing a millimetre and a half proud of the
  // leather and overlapping it, so it is a fitted frame rather than a decal.
  for (const [cx, cy, sx, sy] of [
    [grilleCentreX, grilleTop + 0.003, grilleWidth + 0.012, 0.006],
    [grilleCentreX, grilleBottom - 0.003, grilleWidth + 0.012, 0.006],
    [grilleLeft - 0.003, grilleCentreY, 0.006, grilleHeight + 0.012],
    [grilleRight + 0.003, grilleCentreY, 0.006, grilleHeight + 0.012],
  ] as const) {
    box(brass, [cx, cy, faceZ - 0.0015], [sx, sy, 0.006]);
  }

  // Dial on the lid: brass bezel, dark face, needle. Kept clear of the handle
  // and of the front edge.
  const dial: Vec3 = [0.098, TOP_Y, -0.015];
  cylinder(brass, [dial[0], dial[1] - 0.001, dial[2]], 0.03, 0.007, 20);
  cylinder(dark, [dial[0], dial[1] + 0.006, dial[2]], 0.024, 0.002, 20);
  box(brass, [dial[0] + 0.007, dial[1] + 0.0092, dial[2]], [0.022, 0.0018, 0.0025]);
  box(brassWorn, [dial[0], dial[1] + 0.0105, dial[2]], [0.008, 0.002, 0.008]);

  // Latch on the front face, straddling the parting line, with a worn lever.
  box(brass, [0.1, LID_Y, faceZ - 0.001], [0.045, 0.028, 0.005]);
  box(brassWorn, [0.1, LID_Y - 0.014, faceZ + 0.001], [0.022, 0.01, 0.007]);

  // Hinges on the back face: a leaf on the base, a leaf on the lid, and a
  // knuckle standing proud between them, so they read as hinges from behind.
  for (const x of [-0.085, 0.085]) {
    const backZ = -HALF_Z - 0.0012;
    box(brass, [x, LID_Y - 0.014, backZ - 0.001], [0.044, 0.026, 0.004]);
    box(brass, [x, LID_Y + 0.016, backZ - 0.001], [0.044, 0.026, 0.004]);
    box(brassWorn, [x, LID_Y + 0.001, backZ - 0.003], [0.014, 0.03, 0.01]);
  }

  // Handle: mounts across the lid, a pin block on each, and a worn leather
  // strap looping over both, leaning slightly as a carried handle does.
  const mountZ = 0.072;
  for (const sz of [-1, 1]) {
    box(brass, [0, TOP_Y + 0.0035, sz * mountZ], [0.034, 0.007, 0.022]);
    box(brassWorn, [0, TOP_Y + 0.0105, sz * mountZ], [0.03, 0.006, 0.009]);
  }
  // The strap passes outside the pin blocks and hangs down their outer faces,
  // so it reads as looped over the pins rather than glued on top of them.
  const strapZ = mountZ + 0.0065;
  const strapAt = (t: number): Vec3 => [
    0.012 * Math.sin(Math.PI * t),
    TOP_Y + 0.013 + Math.sin(Math.PI * t) * 0.042,
    strapZ * Math.cos(Math.PI * t),
  ];
  const strapSegments = 8;
  for (let segment = 0; segment < strapSegments; segment += 1) {
    strut(leatherWorn, strapAt(segment / strapSegments), strapAt((segment + 1) / strapSegments), 0.034, 0.008);
  }
  for (const sz of [-1, 1]) {
    strut(leatherWorn, [0, TOP_Y + 0.002, sz * strapZ], [0, TOP_Y + 0.0135, sz * strapZ], 0.008, 0.034);
  }

  return { leather, leatherWorn, brass, brassWorn, dark };
};

/* ------------------------------------------------------------------- write */

const writeGlb = async (
  runtimePath: string,
  name: string,
  parts: ReadonlyArray<{ mesh: Mesh; material: string }>,
  images: ReadonlyMap<string, MaterialImages>,
): Promise<{ triangles: number; bytes: number }> => {
  const document = new Document();
  document.createBuffer();
  const materials = new Map<string, Material>();
  let triangles = 0;
  for (const part of parts) {
    let material = materials.get(part.material);
    if (!material) {
      const maps = images.get(part.material);
      if (!maps) throw new Error(`${name}: no images for ${part.material}`);
      const texture = (label: string, bytes: Uint8Array) =>
        document.createTexture(`${part.material}_${label}`).setImage(bytes).setMimeType("image/jpeg");
      // One ORM texture serves occlusion and metallic-roughness. Building two
      // copies of the same image makes the renderer decode and keep it twice.
      const orm = texture("orm", maps.orm);
      material = document
        .createMaterial(part.material)
        .setBaseColorTexture(texture("base", maps.base))
        .setNormalTexture(texture("normal", maps.normal))
        .setMetallicRoughnessTexture(orm)
        .setOcclusionTexture(orm)
        .setMetallicFactor(1)
        .setRoughnessFactor(1);
      materials.set(part.material, material);
    }
    const primitive = document
      .createPrimitive()
      .setAttribute("POSITION", document.createAccessor().setType("VEC3").setArray(new Float32Array(part.mesh.positions)))
      .setAttribute("NORMAL", document.createAccessor().setType("VEC3").setArray(new Float32Array(addFaceNormals(part.mesh))))
      .setAttribute("TEXCOORD_0", document.createAccessor().setType("VEC2").setArray(new Float32Array(part.mesh.uvs)))
      .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint32Array(part.mesh.indices)))
      .setMaterial(material);
    triangles += part.mesh.indices.length / 3;
    const existing = document.getRoot().listMeshes()[0];
    if (existing) existing.addPrimitive(primitive);
    else {
      const built = document.createMesh(name).addPrimitive(primitive);
      document.createScene(name).addChild(document.createNode(name).setMesh(built));
    }
  }
  const destination = resolve(REPO_ROOT, runtimePath);
  mkdirSync(dirname(destination), { recursive: true });
  await io.write(destination, document);
  return { triangles, bytes: readFileSync(destination).byteLength };
};

const writeCollider = async (runtimePath: string, size: Vec3): Promise<string> => {
  const document = new Document();
  document.createBuffer();
  const [width, height, depth] = size;
  const x = width / 2;
  const z = depth / 2;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const faces: readonly [readonly Vec3[], Vec3][] = [
    [[[-x, 0, -z], [x, 0, -z], [x, height, -z], [-x, height, -z]], [0, 0, -1]],
    [[[x, 0, z], [-x, 0, z], [-x, height, z], [x, height, z]], [0, 0, 1]],
    [[[-x, 0, z], [-x, 0, -z], [-x, height, -z], [-x, height, z]], [-1, 0, 0]],
    [[[x, 0, -z], [x, 0, z], [x, height, z], [x, height, -z]], [1, 0, 0]],
    [[[-x, height, -z], [x, height, -z], [x, height, z], [-x, height, z]], [0, 1, 0]],
    [[[-x, 0, z], [x, 0, z], [x, 0, -z], [-x, 0, -z]], [0, -1, 0]],
  ];
  for (const [corners, normal] of faces) {
    const base = positions.length / 3;
    for (const corner of corners) {
      positions.push(corner[0], corner[1], corner[2]);
      normals.push(normal[0], normal[1], normal[2]);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const primitive = document
    .createPrimitive()
    .setAttribute("POSITION", document.createAccessor("Position").setType("VEC3").setArray(new Float32Array(positions)))
    .setAttribute("NORMAL", document.createAccessor("Normal").setType("VEC3").setArray(new Float32Array(normals)))
    .setIndices(document.createAccessor("Indices").setType("SCALAR").setArray(new Uint16Array(indices)));
  const built = document.createMesh("collider").addPrimitive(primitive);
  document.createScene("collider").addChild(document.createNode("collider").setMesh(built));
  const path = runtimePath.replace("/props/", "/colliders/").replace(/\.glb$/, "_collider.glb");
  const destination = resolve(REPO_ROOT, path);
  mkdirSync(dirname(destination), { recursive: true });
  await io.write(destination, document);
  return path;
};

/* -------------------------------------------------------------------- main */

const main = async (): Promise<void> => {
  const images = new Map<string, MaterialImages>([
    ["leather", await leatherMaterial({ size: 512, colour: [0.215, 0.152, 0.108], scuff: 0.3, roughness: 0.84, seed: 1 })],
    ["leatherWorn", await leatherMaterial({ size: 512, colour: [0.31, 0.222, 0.152], scuff: 1, roughness: 0.62, seed: 7 })],
    ["brass", await brassMaterial()],
    ["brassWorn", await brassMaterial(1)],
    ["dark", await darkMaterial()],
  ]);

  const parts = recorder();
  const size: Vec3 = [HALF_X * 2 + 0.004, TOP_Y + 0.06, HALF_Z * 2 + 0.004];
  const built = await writeGlb("assets/runtime/props/recorder_case.glb", "prop.recorder.case", [
    { mesh: parts.leather, material: "leather" },
    { mesh: parts.leatherWorn, material: "leatherWorn" },
    { mesh: parts.brass, material: "brass" },
    { mesh: parts.brassWorn, material: "brassWorn" },
    { mesh: parts.dark, material: "dark" },
  ], images);
  const colliderPath = await writeCollider("assets/runtime/props/recorder_case.glb", size);
  console.log(`ok   prop.recorder.case — ${built.triangles} tris, ${(built.bytes / 1024).toFixed(0)} KB`);

  const registry = JSON.parse(readFileSync(REGISTRY_PATH, "utf8")) as { assets: Record<string, unknown>[] };
  const catalog = JSON.parse(readFileSync(CATALOG_PATH, "utf8")) as { items: Record<string, unknown>[] };
  const notes =
    "The recorder. Leather case 30 x 22 x 9 cm with a lid and base parting line, wrapped brass corner caps, latch, hinges, a handle on pins lying as if carried, an inset speaker grille with depth behind its bars, and a brass-rimmed dial. Project-original, authored in tools/assets/src/build-recorder.ts.";
  const entry = {
    assetId: "prop.recorder.case",
    kind: "prop",
    status: "ready",
    runtimePath: "assets/runtime/props/recorder_case.glb",
    licenseRecordId: "PROJECT_ORIGINAL_RECORDER",
    colliderPath,
    triangles: built.triangles,
    notes,
  };
  const index = registry.assets.findIndex((candidate) => candidate["assetId"] === "prop.recorder.case");
  if (index === -1) registry.assets.push(entry);
  else registry.assets[index] = entry;

  const catalogEntry = {
    assetId: "prop.recorder.case",
    kind: "prop",
    runtimePath: "assets/runtime/props/recorder_case.glb",
    sourceUrl: "project-original",
    creator: "THE LAST ECHO",
    licence: "project-original (self-authored)",
    licenceUrl: "project-original",
    triangles: built.triangles,
    sizeMeters: size.map((value) => Math.round(value * 100) / 100),
    textureCapPixels: 512,
    colliderPath,
    bytes: built.bytes,
    notes,
  };
  const catalogIndex = catalog.items.findIndex((candidate) => candidate["assetId"] === "prop.recorder.case");
  if (catalogIndex === -1) catalog.items.push(catalogEntry);
  else catalog.items[catalogIndex] = catalogEntry;

  writeFileSync(REGISTRY_PATH, `${JSON.stringify(registry, null, 2)}\n`);
  writeFileSync(CATALOG_PATH, `${JSON.stringify(catalog, null, 2)}\n`);

  const proofPath = resolve(REPO_ROOT, "assets/licenses/proof_PROJECT_ORIGINAL_RECORDER.html");
  writeFileSync(
    proofPath,
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Licence record PROJECT_ORIGINAL_RECORDER</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem}</style></head>
<body>
<h1>PROJECT_ORIGINAL_RECORDER</h1>
<p><strong>Asset:</strong> prop.recorder.case<br>
<strong>Runtime path:</strong> assets/runtime/props/recorder_case.glb<br>
<strong>Origin:</strong> self-authored for THE LAST ECHO. No third-party geometry, no third-party texture.<br>
<strong>Generated by:</strong> tools/assets/src/build-recorder.ts (<code>pnpm build:recorder</code>), deterministic.<br>
<strong>Materials:</strong> leather generated in the same file from periodic noise; brass and grille dark generated in the same file. No library texture is used.<br>
<strong>Redistribution:</strong> project original, ships with the game.</p>
<p>No external licence applies. This page exists so the audit has a record rather than an exemption.</p>
</body></html>
`,
  );

  const lines = readFileSync(CSV_PATH, "utf8").trimEnd().split("\n");
  const filtered = lines.filter((line) => !line.startsWith("PROJECT_ORIGINAL_RECORDER,"));
  const row: string[] = [
    "PROJECT_ORIGINAL_RECORDER",
    "recorder_case.glb",
    "prop",
    "self-authored",
    "https://github.com/MohammedAydan/the-last-echo/blob/main/tools/assets/src/build-recorder.ts",
    "THE LAST ECHO",
    "project-original",
    "project-original",
    new Date().toISOString().slice(0, 10),
    "assets/licenses/proof_PROJECT_ORIGINAL_RECORDER.html",
    "authored in build-recorder.ts; leather, brass and grille materials generated in the same file",
    "not-required",
    "yes",
    "project-original",
    "asset-pipeline-agent",
    "approved",
  ];
  filtered.push(row.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(","));
  writeFileSync(CSV_PATH, `${filtered.join("\n")}\n`);
};

/** Aged brass: warm, mottled, with polish where hands go. `wear` 0..1. */
const brassMaterial = async (wear = 0): Promise<MaterialImages> => {
  const size = 512;
  const mottle = fbm(size, 8, 3, 101);
  const grain = fbm(size, 90, 2, 131);
  const polish = ridged(size, 12, 2, 151);
  const base = Buffer.alloc(size * size * 3);
  const orm = Buffer.alloc(size * size * 3);
  for (let index = 0; index < size * size; index += 1) {
    const shade = 0.55 + (mottle[index] ?? 0.5) * 0.35 + (grain[index] ?? 0.5) * 0.1;
    const shine = Math.max(0, ((polish[index] ?? 0.5) - 0.6) / 0.4) * (0.35 + wear * 0.45);
    base[index * 3] = Math.round(Math.min(1, (0.52 + shine) * shade) * 255);
    base[index * 3 + 1] = Math.round(Math.min(1, (0.38 + shine * 0.9) * shade) * 255);
    base[index * 3 + 2] = Math.round(Math.min(1, (0.16 + shine * 0.6) * shade) * 255);
    orm[index * 3] = 255;
    orm[index * 3 + 1] = Math.round(Math.min(1, Math.max(0.22, 0.55 - shine * 0.3 - wear * 0.1)) * 255);
    orm[index * 3 + 2] = Math.round((0.75 + (grain[index] ?? 0.5) * 0.2) * 255);
  }
  const encode = async (pixels: Buffer): Promise<Uint8Array> => {
    const buffer = await sharp(pixels, { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality: 94 }).toBuffer();
    return new Uint8Array(buffer);
  };
  const height = new Float32Array(size * size);
  for (let index = 0; index < height.length; index += 1) height[index] = (grain[index] ?? 0.5) * 0.7 + (mottle[index] ?? 0.5) * 0.3;
  return { base: await encode(base), normal: await encode(normalFromHeight(height, size, 1.2)), orm: await encode(orm) };
};

/** The grille interior: near-black, matte, no detail to read. */
const darkMaterial = async (): Promise<MaterialImages> => {
  const size = 128;
  const base = Buffer.alloc(size * size * 3, 14);
  const orm = Buffer.alloc(size * size * 3);
  for (let index = 0; index < size * size; index += 1) {
    orm[index * 3] = 255;
    orm[index * 3 + 1] = 230;
    orm[index * 3 + 2] = 0;
  }
  const encode = async (pixels: Buffer): Promise<Uint8Array> => {
    const buffer = await sharp(pixels, { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
    return new Uint8Array(buffer);
  };
  const height = new Float32Array(size * size).fill(0.5);
  return { base: await encode(base), normal: await encode(normalFromHeight(height, size, 1)), orm: await encode(orm) };
};

await main();
