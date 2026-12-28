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

/**
 * A worn leather hide, generated rather than borrowed: fine irregular creases
 * in the normal, a mottled mid-brown base with lighter scuffing where a hand
 * and a strap rub, and a roughness that follows the creases.
 */
const leatherMaterial = async (size: number): Promise<MaterialImages> => {
  const creases = ridged(size, 40, 4, 3);
  const grain = fbm(size, 160, 2, 11);
  const mottle = fbm(size, 6, 3, 29);
  const scuffs = ridged(size, 9, 2, 71);

  const height = new Float32Array(size * size);
  for (let index = 0; index < height.length; index += 1) {
    height[index] = (creases[index] ?? 0.5) * 0.65 + (grain[index] ?? 0.5) * 0.35;
  }

  const base = Buffer.alloc(size * size * 3);
  const orm = Buffer.alloc(size * size * 3);
  for (let index = 0; index < size * size; index += 1) {
    const crease = height[index] ?? 0.5;
    const shade = 0.55 + (mottle[index] ?? 0.5) * 0.35 + (grain[index] ?? 0.5) * 0.1;
    const scuff = Math.max(0, ((scuffs[index] ?? 0.5) - 0.72) / 0.28) * 0.5;
    // Dark brown leather, lightened where it has been rubbed.
    const r = (0.24 + crease * 0.06) * shade + scuff * 0.32;
    const g = (0.16 + crease * 0.04) * shade + scuff * 0.26;
    const b = (0.11 + crease * 0.03) * shade + scuff * 0.2;
    base[index * 3] = Math.round(Math.min(1, r) * 255);
    base[index * 3 + 1] = Math.round(Math.min(1, g) * 255);
    base[index * 3 + 2] = Math.round(Math.min(1, b) * 255);
    // Roughness rises in the creases, falls on the rubbed patches.
    const roughness = Math.min(1, Math.max(0, 0.72 + (1 - crease) * 0.18 - scuff * 0.3));
    orm[index * 3] = 255;
    orm[index * 3 + 1] = Math.round(roughness * 255);
    orm[index * 3 + 2] = 0;
  }

  const encode = async (pixels: Buffer, channels: 1 | 3): Promise<Uint8Array> => {
    const buffer = await sharp(pixels, { raw: { width: size, height: size, channels } }).jpeg({ quality: 94 }).toBuffer();
    return new Uint8Array(buffer);
  };
  return {
    base: await encode(base, 3),
    normal: await encode(normalFromHeight(height, size, 2.6), 3),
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
const recorder = (): { leather: Mesh; brass: Mesh; dark: Mesh } => {
  const leather = mesh();
  const brass = mesh();
  const dark = mesh();

  // Base: inset 2 mm all round so the lid reads as a lid.
  box(leather, [0, LID_Y / 2, 0], [HALF_X * 2 - 0.004, LID_Y, HALF_Z * 2 - 0.004]);
  // Lid: full size plus a 1.5 mm lip that overhangs the base. The lid is built
  // as a core plus a front plate with a hole in it, so the grille can actually
  // be recessed instead of buried inside a solid box.
  const lidHeight = TOP_Y - LID_Y - 0.002;
  const lidMidY = LID_Y + 0.001 + lidHeight / 2;
  const lidZFront = HALF_Z + 0.0015;
  const plateThickness = 0.007;
  box(leather, [0, lidMidY, -(plateThickness / 2)], [HALF_X * 2 + 0.003, lidHeight, (lidZFront - plateThickness) * 2]);
  // Parting gap: a dark shadow line all the way round.
  box(dark, [0, LID_Y, 0], [HALF_X * 2 - 0.001, 0.002, HALF_Z * 2 - 0.001]);

  // Corner caps: two plates per corner, flush with the faces they cover, so
  // they wrap the corner instead of sticking out past it.
  const capLength = 0.035;
  const capThickness = 0.0025;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * HALF_X;
      const z = sz * HALF_Z;
      for (const [y0, y1] of [[0.001, LID_Y - 0.002], [LID_Y + 0.004, TOP_Y - 0.002]] as const) {
        const height = y1 - y0;
        const midY = y0 + height / 2;
        // Plate on the long face (thin in Z), reaching back from the corner.
        box(brass, [x - sx * (capLength / 2), midY, z - sz * capThickness / 2], [capLength, height, capThickness]);
        // Plate on the short face (thin in X).
        box(brass, [x - sx * capThickness / 2, midY, z - sz * (capLength / 2)], [capThickness, height, capLength]);
      }
    }
  }

  // Speaker grille: a real inset panel across a third of the front face, with
  // a dark cavity behind it and brass framing the opening.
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
  const lidLeft = -HALF_X - 0.0015;
  const lidRight = HALF_X + 0.0015;
  const lidBottom = LID_Y + 0.001;
  const lidTop = LID_Y + 0.001 + lidHeight;
  box(leather, [(lidLeft + grilleLeft) / 2, lidMidY, plateMid], [grilleLeft - lidLeft, lidHeight, plateThickness]);
  box(leather, [(grilleRight + lidRight) / 2, lidMidY, plateMid], [lidRight - grilleRight, lidHeight, plateThickness]);
  box(leather, [grilleCentreX, (grilleBottom + lidBottom) / 2, plateMid], [grilleWidth, grilleBottom - lidBottom, plateThickness]);
  box(leather, [grilleCentreX, (grilleTop + lidTop) / 2, plateMid], [grilleWidth, lidTop - grilleTop, plateThickness]);
  box(dark, [grilleCentreX, grilleCentreY, faceZ - plateThickness - 0.009], [grilleWidth, grilleHeight, 0.02]);
  for (let slot = 0; slot < 5; slot += 1) {
    const y = grilleBottom + 0.004 + slot * 0.0075;
    box(brass, [grilleCentreX, y, faceZ - plateThickness - 0.004], [grilleWidth - 0.008, 0.004, 0.005]);
  }
  // Brass frame around the opening, proud of the leather by a millimetre.
  for (const [cx, cy, sx, sy] of [
    [grilleCentreX, grilleTop + 0.0025, grilleWidth + 0.008, 0.005],
    [grilleCentreX, grilleBottom - 0.0025, grilleWidth + 0.008, 0.005],
    [grilleLeft - 0.0025, grilleCentreY, 0.005, grilleHeight + 0.01],
    [grilleRight + 0.0025, grilleCentreY, 0.005, grilleHeight + 0.01],
  ] as const) {
    box(brass, [cx, cy, faceZ - 0.002], [sx, sy, 0.004]);
  }
  // Frame around the opening.
  for (const [dx, dy, sx, sy] of [
    [0, grilleHeight / 2 + 0.0025, grilleWidth + 0.006, 0.005],
    [0, -grilleHeight / 2 - 0.0025, grilleWidth + 0.006, 0.005],
    [grilleWidth / 2 + 0.0025, 0, 0.005, grilleHeight + 0.011],
    [-grilleWidth / 2 - 0.0025, 0, 0.005, grilleHeight + 0.011],
  ] as const) {
    box(brass, [grilleCentreX + dx, grilleCentreY + dy, faceZ - 0.001], [sx, sy, 0.004]);
  }

  // Dial on the lid, brass bezel with a dark face and a needle.
  const dial: Vec3 = [0.075, TOP_Y, 0];
  cylinder(brass, [dial[0], dial[1] - 0.001, dial[2]], 0.033, 0.007, 20);
  cylinder(dark, [dial[0], dial[1] + 0.006, dial[2]], 0.026, 0.002, 20);
  box(brass, [dial[0], dial[1] + 0.0095, dial[2]], [0.036, 0.002, 0.0035]);

  // Latch on the front face, on the parting line.
  box(brass, [0.1, LID_Y, faceZ - 0.001], [0.045, 0.028, 0.005]);
  box(brass, [0.1, LID_Y - 0.014, faceZ + 0.001], [0.022, 0.01, 0.007]);

  // Hinges on the back face.
  for (const x of [-0.085, 0.085]) {
    box(brass, [x, LID_Y, -HALF_Z - 0.0015], [0.04, 0.022, 0.005]);
  }

  // Handle: two mounts with pins, strap lying at an angle as if carried.
  const mountX = 0.062;
  for (const sx of [-1, 1]) {
    box(brass, [sx * mountX, TOP_Y + 0.004, 0], [0.024, 0.008, 0.022]);
    cylinder(brass, [sx * mountX, TOP_Y + 0.008, 0], 0.005, 0.016, 8);
  }
  const tilt = 0.22; // radians: the strap leans to one side, as a carried handle does
  const arc: readonly [number, number][] = [
    [-mountX, 0.01], [-mountX + 0.012, 0.036], [0, 0.05], [mountX - 0.012, 0.036], [mountX, 0.01],
  ];
  for (let index = 0; index < arc.length - 1; index += 1) {
    const [x0, y0] = arc[index]!;
    const [x1, y1] = arc[index + 1]!;
    const lift = (x: number): number => Math.sin(tilt) * x;
    strut(
      leather,
      [x0, TOP_Y + y0 + lift(x0), lift(x0) * 0.35],
      [x1, TOP_Y + y1 + lift(x1), lift(x1) * 0.35],
      0.028,
      0.007,
    );
  }

  return { leather, brass, dark };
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
      material = document
        .createMaterial(part.material)
        .setBaseColorTexture(texture("base", maps.base))
        .setNormalTexture(texture("normal", maps.normal))
        .setMetallicRoughnessTexture(texture("orm", maps.orm))
        .setOcclusionTexture(texture("orm", maps.orm))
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
  const leatherMaps = await leatherMaterial(512);
  const brassMaps: MaterialImages = {
    base: leatherMaps.base,
    normal: leatherMaps.normal,
    orm: leatherMaps.orm,
  };
  void brassMaps;

  const images = new Map<string, MaterialImages>([
    ["leather", leatherMaps],
    ["brass", await brassMaterial()],
    ["dark", await darkMaterial()],
  ]);

  const parts = recorder();
  const size: Vec3 = [HALF_X * 2 + 0.004, TOP_Y + 0.06, HALF_Z * 2 + 0.004];
  const built = await writeGlb("assets/runtime/props/recorder_case.glb", "prop.recorder.case", [
    { mesh: parts.leather, material: "leather" },
    { mesh: parts.brass, material: "brass" },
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

/** Aged brass: warm, mottled, with polish where hands go. */
const brassMaterial = async (): Promise<MaterialImages> => {
  const size = 512;
  const mottle = fbm(size, 8, 3, 101);
  const grain = fbm(size, 90, 2, 131);
  const polish = ridged(size, 12, 2, 151);
  const base = Buffer.alloc(size * size * 3);
  const orm = Buffer.alloc(size * size * 3);
  for (let index = 0; index < size * size; index += 1) {
    const shade = 0.55 + (mottle[index] ?? 0.5) * 0.35 + (grain[index] ?? 0.5) * 0.1;
    const shine = Math.max(0, ((polish[index] ?? 0.5) - 0.6) / 0.4) * 0.35;
    base[index * 3] = Math.round(Math.min(1, (0.52 + shine) * shade) * 255);
    base[index * 3 + 1] = Math.round(Math.min(1, (0.38 + shine * 0.9) * shade) * 255);
    base[index * 3 + 2] = Math.round(Math.min(1, (0.16 + shine * 0.6) * shade) * 255);
    orm[index * 3] = 255;
    orm[index * 3 + 1] = Math.round(Math.min(1, Math.max(0.25, 0.55 - shine * 0.3)) * 255);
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
