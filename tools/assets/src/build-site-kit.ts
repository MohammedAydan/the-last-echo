/**
 * Builds the pieces of site kit that no CC0 library sells, plus the recorder.
 *
 * Imported props are licensed; these are authored here and reproducible from
 * this file. Materials are lifted from the library's own GLBs, so a sandbag and
 * the tent canvas are the same cloth and the recorder's leather is graded from
 * the same hessian.
 *
 * Contract, same as every imported prop: Y-up, metres, footprint centred on
 * x/z, base at y = 0, textures embedded, box collider beside each mesh.
 *
 * Run: pnpm build:site-kit
 */
import { Document, NodeIO, type Material } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
  readonly positions: number[];
  readonly uvs: number[];
  readonly indices: number[];
}

interface MaterialImages {
  readonly base: Uint8Array;
  readonly normal: Uint8Array;
  readonly orm: Uint8Array;
}

type Grade = { readonly saturation?: number; readonly brightness?: number };

const emptyMesh = (): { positions: number[]; uvs: number[]; indices: number[] } => ({
  positions: [],
  uvs: [],
  indices: [],
});

/** Lifts the three maps out of a library material GLB. */
const materialImages = async (glbPath: string): Promise<MaterialImages> => {
  const document = await io.read(resolve(REPO_ROOT, glbPath));
  const material = document.getRoot().listMaterials()[0];
  if (!material) throw new Error(`no material in ${glbPath}`);
  const base = material.getBaseColorTexture()?.getImage();
  const normal = material.getNormalTexture()?.getImage();
  const orm = material.getMetallicRoughnessTexture()?.getImage();
  if (!base || !normal || !orm) throw new Error(`${glbPath} is missing a PBR map`);
  return { base, normal, orm };
};

/** Base colour only: the normal map is what keeps a weave or a grain legible. */
const gradeImage = async (bytes: Uint8Array, grade: Grade): Promise<Uint8Array> => {
  const modulate: { saturation?: number; brightness?: number } = {};
  if (grade.saturation !== undefined) modulate.saturation = grade.saturation;
  if (grade.brightness !== undefined) modulate.brightness = grade.brightness;
  const graded = await sharp(Buffer.from(bytes)).modulate(modulate).jpeg({ quality: 92 }).toBuffer();
  return new Uint8Array(graded);
};

const shrink = async (bytes: Uint8Array, cap: number): Promise<Uint8Array> => {
  const metadata = await sharp(Buffer.from(bytes)).metadata();
  if (Math.max(metadata.width ?? 0, metadata.height ?? 0) <= cap) return bytes;
  const resized = await sharp(Buffer.from(bytes))
    .resize(cap, cap, { fit: "inside", kernel: "lanczos3" })
    .jpeg({ quality: 92 })
    .toBuffer();
  return new Uint8Array(resized);
};

const prepare = async (images: MaterialImages, grade: Grade | undefined, cap: number): Promise<MaterialImages> => {
  const graded = grade ? { ...images, base: await gradeImage(images.base, grade) } : images;
  return {
    base: await shrink(graded.base, cap),
    normal: await shrink(graded.normal, cap),
    orm: await shrink(graded.orm, cap),
  };
};

const addFaceNormals = (mesh: Mesh): Float32Array => {
  const normals = new Float32Array(mesh.positions.length);
  const add = (target: Float32Array, at: number, v: Vec3): void => {
    target[at] = (target[at] ?? 0) + v[0];
    target[at + 1] = (target[at + 1] ?? 0) + v[1];
    target[at + 2] = (target[at + 2] ?? 0) + v[2];
  };
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = [mesh.indices[i]!, mesh.indices[i + 1]!, mesh.indices[i + 2]!];
    const pa: Vec3 = [mesh.positions[a * 3]!, mesh.positions[a * 3 + 1]!, mesh.positions[a * 3 + 2]!];
    const pb: Vec3 = [mesh.positions[b * 3]!, mesh.positions[b * 3 + 1]!, mesh.positions[b * 3 + 2]!];
    const pc: Vec3 = [mesh.positions[c * 3]!, mesh.positions[c * 3 + 1]!, mesh.positions[c * 3 + 2]!];
    const u: Vec3 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const v: Vec3 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    add(normals, a * 3, n);
    add(normals, b * 3, n);
    add(normals, c * 3, n);
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!);
    // Degenerate triangles leave a zero normal; the validator rejects those,
    // so fall back to straight up rather than shipping a broken accessor.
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

interface Part {
  readonly mesh: Mesh;
  readonly material: string;
}

/** One GLB, one primitive per material, textures embedded. */
const writeGlb = async (
  runtimePath: string,
  name: string,
  parts: readonly Part[],
  materials: ReadonlyMap<string, MaterialImages>,
): Promise<{ triangles: number; bytes: number }> => {
  const document = new Document();
  document.createBuffer();
  const built = new Map<string, Material>();
  let triangles = 0;

  for (const part of parts) {
    let material = built.get(part.material);
    if (!material) {
      const images = materials.get(part.material);
      if (!images) throw new Error(`${name}: no images for material ${part.material}`);
      const texture = (label: string, bytes: Uint8Array) =>
        document.createTexture(`${part.material}_${label}`).setImage(bytes).setMimeType("image/jpeg");
      material = document
        .createMaterial(part.material)
        .setBaseColorTexture(texture("base", images.base))
        .setNormalTexture(texture("normal", images.normal))
        .setMetallicRoughnessTexture(texture("orm", images.orm))
        .setOcclusionTexture(texture("orm", images.orm))
        .setMetallicFactor(1)
        .setRoughnessFactor(1);
      built.set(part.material, material);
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
      const mesh = document.createMesh(name).addPrimitive(primitive);
      document.createScene(name).addChild(document.createNode(name).setMesh(mesh));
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
  const mesh = document.createMesh("collider").addPrimitive(primitive);
  document.createScene("collider").addChild(document.createNode("collider").setMesh(mesh));
  const path = runtimePath.replace("/props/", "/colliders/").replace(/\.glb$/, "_collider.glb");
  const destination = resolve(REPO_ROOT, path);
  mkdirSync(dirname(destination), { recursive: true });
  await io.write(destination, document);
  return path;
};

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/* ------------------------------------------------------------------ sandbag */

const sandbag = (length: number, height: number, width: number): Mesh => {
  const SEGMENTS = 28;
  const RINGS = 16;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let ring = 0; ring <= RINGS; ring += 1) {
    const u = ring / RINGS;
    const bulge = Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, u))), 0.42);
    const neck = 1 - 0.74 * smoothstep(0.78, 1, u);
    const ry = (height / 2) * Math.max(0.12, bulge * neck);
    const rz = (width / 2) * Math.max(0.12, bulge * neck);
    for (let segment = 0; segment <= SEGMENTS; segment += 1) {
      const v = (segment / SEGMENTS) * Math.PI * 2;
      const wrinkle = 1 + 0.045 * Math.sin(v * 6 + u * 9) + 0.03 * Math.sin(v * 11 - u * 5);
      const yRaw = Math.sin(v) * ry * wrinkle;
      const y = yRaw < 0 ? yRaw * 0.42 : yRaw;
      const z = Math.cos(v) * rz * wrinkle;
      positions.push(length * (u - 0.5), y + height * 0.42, z);
      uvs.push(u * 2.4, (segment / SEGMENTS) * 1.2);
    }
  }
  for (let ring = 0; ring < RINGS; ring += 1) {
    for (let segment = 0; segment < SEGMENTS; segment += 1) {
      const a = ring * (SEGMENTS + 1) + segment;
      const b = a + SEGMENTS + 1;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  return { positions, uvs, indices };
};

/* ------------------------------------------------------------------- ladder */

const leaningLadder = (height: number, tiltDegrees: number): Mesh => {
  const mesh = emptyMesh();
  const tilt = (tiltDegrees * Math.PI) / 180;
  const box = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number): void => {
    const hx = sx / 2;
    const hy = sy / 2;
    const hz = sz / 2;
    const corners: Vec3[] = [
      [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
      [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
    ];
    const base = mesh.positions.length / 3;
    for (const corner of corners) {
      const x = cx + corner[0];
      const y = cy + corner[1];
      const z = cz + corner[2];
      mesh.positions.push(x, y * Math.cos(tilt), y * Math.sin(tilt) + z);
      mesh.uvs.push((x + corner[2]) * 1.6, y * 1.1);
    }
    const faces = [
      0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1,
      3, 2, 6, 3, 6, 7, 0, 3, 7, 0, 7, 4, 1, 5, 6, 1, 6, 2,
    ];
    for (const offset of faces) mesh.indices.push(base + offset);
  };
  const railHalf = 0.21;
  box(-railHalf, height / 2, 0, 0.055, height, 0.09);
  box(railHalf, height / 2, 0, 0.055, height, 0.09);
  const rungs = Math.floor((height - 0.2) / 0.3);
  for (let rung = 0; rung <= rungs; rung += 1) {
    const y = 0.18 + rung * 0.3;
    if (y > height - 0.1) break;
    box(0, y, 0, railHalf * 2, 0.035, 0.05);
  }
  return mesh;
};

/* ----------------------------------------------------------------- scaffold */

const pushStrut = (
  mesh: { positions: number[]; uvs: number[]; indices: number[] },
  from: Vec3,
  to: Vec3,
  width: number,
  depth: number,
): void => {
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
  const half = [length / 2, width / 2, depth / 2];
  const centre: Vec3 = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2];
  const base = mesh.positions.length / 3;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const along = sx * half[0]!;
        const across = sy * half[1]!;
        const thick = sz * half[2]!;
        mesh.positions.push(
          centre[0]! + d[0]! * along + r[0]! * across + u[0]! * thick,
          centre[1]! + d[1]! * along + r[1]! * across + u[1]! * thick,
          centre[2]! + d[2]! * along + r[2]! * across + u[2]! * thick,
        );
        mesh.uvs.push(along * 0.55 + across * 0.2, (across + thick) * 0.55);
      }
    }
  }
  const faces = [
    0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1,
    2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3,
  ];
  for (const offset of faces) mesh.indices.push(base + offset);
};

const scaffoldFrame = (): { mesh: Mesh; size: Vec3 } => {
  const mesh = emptyMesh();
  const halfX = 0.95;
  const halfZ = 0.62;
  const height = 3.6;
  const levels = [1.1, 2.2, 3.4];
  const post = 0.095;
  for (const x of [-halfX, halfX]) {
    for (const z of [-halfZ, halfZ]) pushStrut(mesh, [x, 0, z], [x, height, z], post, post);
  }
  for (const y of levels) {
    for (const z of [-halfZ, halfZ]) pushStrut(mesh, [-halfX, y, z], [halfX, y, z], 0.075, 0.09);
    for (const x of [-halfX, halfX]) pushStrut(mesh, [x, y, -halfZ], [x, y, halfZ], 0.075, 0.09);
  }
  for (const z of [-halfZ, halfZ]) {
    pushStrut(mesh, [-halfX, 0.1, z], [halfX, 2.2, z], 0.06, 0.045);
    pushStrut(mesh, [halfX, 0.1, z], [-halfX, 2.2, z], 0.06, 0.045);
  }
  const planks = 7;
  for (let plank = 0; plank < planks; plank += 1) {
    const z = -halfZ + 0.09 + (plank * (halfZ * 2 - 0.18)) / (planks - 1);
    pushStrut(mesh, [-halfX - 0.08, 2.24, z], [halfX + 0.08, 2.24, z], 0.19, 0.045);
  }
  pushStrut(mesh, [-halfX - 0.08, 2.36, halfZ], [halfX + 0.08, 2.36, halfZ], 0.12, 0.03);
  return { mesh, size: [halfX * 2 + 0.16, height, halfZ * 2 + 0.12] };
};



/** A 1 m quad, the carrier the material families use. */
const unitQuad = (): Mesh => {
  const mesh = emptyMesh();
  const positions = mesh.positions as number[];
  const uvs = mesh.uvs as number[];
  const indices = mesh.indices as number[];
  positions.push(0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1);
  uvs.push(0, 1, 1, 1, 1, 0, 0, 0);
  indices.push(0, 1, 2, 0, 2, 3);
  return mesh;
};

/* -------------------------------------------------------------- detail maps */

/** Deterministic value noise on a periodic lattice, so the result tiles. */
const periodicNoise = (size: number, frequency: number, seed: number): Float32Array => {
  const out = new Float32Array(size * size);
  const lattice = Math.max(2, Math.round(frequency));
  const hash = (x: number, y: number): number => {
    const n = Math.sin((x % lattice) * 127.1 + (y % lattice) * 311.7 + seed * 74.7) * 43758.5453;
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

/** fBm over the periodic lattice: every octave keeps the tiling. */
const fbm = (size: number, baseFrequency: number, octaves: number, seed: number): Float32Array => {
  const out = new Float32Array(size * size);
  let amplitude = 1;
  let total = 0;
  for (let octave = 0; octave < octaves; octave += 1) {
    const layer = periodicNoise(size, baseFrequency * Math.pow(2, octave), seed + octave * 13);
    for (let index = 0; index < out.length; index += 1) out[index] = (out[index] ?? 0) + (layer[index] ?? 0) * amplitude;
    total += amplitude;
    amplitude *= 0.5;
  }
  for (let index = 0; index < out.length; index += 1) out[index] = (out[index] ?? 0) / total;
  return out;
};

const detailMap = async (size: number, field: Float32Array, floor: number, contrast: number): Promise<Uint8Array> => {
  const pixels = Buffer.alloc(size * size);
  for (let index = 0; index < field.length; index += 1) {
    const raw = (field[index] ?? 0.5) * contrast + (1 - contrast) * 0.5;
    const value = floor + (1 - floor) * Math.min(1, Math.max(0, raw));
    pixels[index] = Math.round(Math.min(1, Math.max(0, value)) * 255);
  }
  const encoded = await sharp(pixels, { raw: { width: size, height: size, channels: 1 } }).jpeg({ quality: 96 }).toBuffer();
  return new Uint8Array(encoded);
};

const flatNormal = async (size: number): Promise<Uint8Array> => {
  const pixels = Buffer.alloc(size * size * 3);
  for (let index = 0; index < size * size; index += 1) {
    pixels[index * 3] = 128;
    pixels[index * 3 + 1] = 128;
    pixels[index * 3 + 2] = 255;
  }
  const encoded = await sharp(pixels, { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality: 96 }).toBuffer();
  return new Uint8Array(encoded);
};

const neutralOrm = async (size: number, roughness: number): Promise<Uint8Array> => {
  const pixels = Buffer.alloc(size * size * 3);
  for (let index = 0; index < size * size; index += 1) {
    pixels[index * 3] = 255;
    pixels[index * 3 + 1] = Math.round(roughness * 255);
    pixels[index * 3 + 2] = 0;
  }
  const encoded = await sharp(pixels, { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality: 96 }).toBuffer();
  return new Uint8Array(encoded);
};

const detailMaterial = async (
  size: number,
  field: Float32Array,
  floor: number,
  contrast: number,
  roughness: number,
): Promise<MaterialImages> => ({
  base: await detailMap(size, field, floor, contrast),
  normal: await flatNormal(size),
  orm: await neutralOrm(size, roughness),
});

/* --------------------------------------------------------------------- items */

interface KitItem {
  readonly assetId: string;
  readonly runtimePath: string;
  readonly parts: readonly Part[];
  readonly size: Vec3;
  readonly notes: string;
  readonly materials: readonly string[];
  readonly grades: Readonly<Record<string, Grade | undefined>>;
  readonly licenseRecordId?: string;
  readonly proof?: string;
}

const main = async (): Promise<void> => {
  const canvas = await materialImages("assets/runtime/materials/fabric_canvas.glb");
  const timber = await materialImages("assets/runtime/materials/timber_weathered.glb");
  const steel = await materialImages("assets/runtime/materials/steel_rusty.glb");

  // The library has no leather and no brass, so both are graded from what it
  // does have: coarse hessian reads as grain at case scale, rusty steel as aged
  // brass once its colour is pushed warm.
  const leather = await prepare(canvas, { saturation: 0.55, brightness: 0.92 }, 512);
  const brass = await prepare(steel, { saturation: 1.35, brightness: 1.3 }, 512);
  const dark = await prepare(canvas, { saturation: 0.2, brightness: 0.12 }, 256);
  const hessian = await prepare(canvas, { saturation: 0.8, brightness: 0.55 }, 512);
  const weathered = await prepare(timber, undefined, 512);

  const sandDetail = await detailMaterial(512, fbm(512, 96, 3, 7), 0.82, 1.6, 0.75);
  const canvasDetail = await detailMaterial(512, fbm(512, 48, 4, 23), 0.84, 1.5, 0.8);
  const macroDetail = await detailMaterial(256, fbm(256, 3, 4, 41), 0.75, 1.2, 0.9);
  const detailImages: Record<string, MaterialImages> = {
    "mat.detail.sand_01": sandDetail,
    "mat.detail.canvas_01": canvasDetail,
    "mat.detail.macro_01": macroDetail,
  };

  const materials = new Map<string, MaterialImages>([
    ["leather", leather],
    ["brass", brass],
    ["dark", dark],
    ["hessian", hessian],
    ["timber", weathered],
  ]);

  const bag = (size: Vec3): readonly Part[] => [{ mesh: sandbag(...size), material: "hessian" }];

  const items: KitItem[] = [
    {
      assetId: "prop.sandbag.hessian_01",
      runtimePath: "assets/runtime/props/sandbag_hessian_01.glb",
      parts: bag([0.5, 0.17, 0.29]),
      size: [0.5, 0.17, 0.29],
      notes: "Hessian sandbag, 50 cm. Filled pillow with a tied neck; the trench rail and revetment.",
      materials: ["hessian"],
      grades: { hessian: { saturation: 0.8, brightness: 0.55 } },
    },
    {
      assetId: "prop.sandbag.hessian_02",
      runtimePath: "assets/runtime/props/sandbag_hessian_02.glb",
      parts: bag([0.42, 0.14, 0.24]),
      size: [0.42, 0.14, 0.24],
      notes: "Hessian sandbag, 42 cm, for stacking the lower course.",
      materials: ["hessian"],
      grades: { hessian: { saturation: 0.8, brightness: 0.55 } },
    },
    {
      assetId: "prop.sandbag.hessian_03",
      runtimePath: "assets/runtime/props/sandbag_hessian_03.glb",
      parts: bag([0.58, 0.19, 0.32]),
      size: [0.58, 0.19, 0.32],
      notes: "Hessian sandbag, 58 cm, slumped. Breaks the course line.",
      materials: ["hessian"],
      grades: { hessian: { saturation: 0.8, brightness: 0.55 } },
    },
    {
      assetId: "env.scaffold.timber_01",
      runtimePath: "assets/runtime/env/scaffold_timber_01.glb",
      parts: [{ mesh: scaffoldFrame().mesh, material: "timber" }],
      size: scaffoldFrame().size,
      notes: "Timber scaffold tower, 2.06 x 3.6 x 1.36 m, deck at 2.2 m. Posts, three ledger levels, transoms, diagonal bracing on both long faces, plank deck and toe board.",
      materials: ["timber"],
      grades: {},
    },
    {
      assetId: "prop.ladder.leaning_01",
      runtimePath: "assets/runtime/props/ladder_leaning_01.glb",
      parts: [{ mesh: leaningLadder(3.5, 8), material: "timber" }],
      size: [0.48, 3.47, 0.5],
      notes: "Leaning ladder, 3.5 m, two rails and twelve rungs, tilted 8 degrees in the mesh so it leans into the pit wall.",
      materials: ["timber"],
      grades: {},
    },
    {
      assetId: "mat.detail.sand_01",
      runtimePath: "assets/runtime/materials/detail_sand_01.glb",
      parts: [{ mesh: unitQuad(), material: "detail" }],
      size: [1, 0, 1],
      notes: "Sand detail map. Greyscale grain and grit, tileable, values 0.82-1.0. Multiply over mat.sand.desert_01 at 0.5 m per tile to restore detail past 15 m. Neutral: it does not shift hue.",
      materials: ["detail"],
      grades: {},
    },
    {
      assetId: "mat.detail.canvas_01",
      runtimePath: "assets/runtime/materials/detail_canvas_01.glb",
      parts: [{ mesh: unitQuad(), material: "detail" }],
      size: [1, 0, 1],
      notes: "Canvas detail map. Greyscale weave and slub, tileable, values 0.84-1.0. Multiply over mat.fabric.canvas_01 at 0.4 m per tile for the tent and canopy slabs.",
      materials: ["detail"],
      grades: {},
    },
    {
      assetId: "mat.detail.macro_01",
      runtimePath: "assets/runtime/materials/detail_macro_01.glb",
      parts: [{ mesh: unitQuad(), material: "detail" }],
      size: [1, 0, 1],
      notes: "Macro variation map. Very low frequency luminance, tileable at 100 m per tile, values 0.75-1.0. Multiply over the ground so no two stretches of sand read identical.",
      materials: ["detail"],
      grades: {},
    },
  ];

  const registry = JSON.parse(readFileSync(REGISTRY_PATH, "utf8")) as { assets: Record<string, unknown>[] };
  const catalog = JSON.parse(readFileSync(CATALOG_PATH, "utf8")) as { items: Record<string, unknown>[] };
  const index = new Map(registry.assets.map((entry, position) => [entry["assetId"], position]));

  for (const item of items) {
    const images = detailImages[item.assetId];
    const built = await writeGlb(
      item.runtimePath,
      item.assetId,
      item.parts,
      images ? new Map([["detail", images]]) : materials,
    );
    const colliderPath = await writeCollider(item.runtimePath, item.size);
    const kind = item.assetId.startsWith("env.") ? "env" : "prop";
    const size = item.size.map((value) => Math.round(value * 100) / 100) as unknown as Vec3;
    const licenseRecordId = item.licenseRecordId ?? "project-original";
    const entry = {
      assetId: item.assetId,
      kind,
      status: "ready",
      runtimePath: item.runtimePath,
      licenseRecordId,
      colliderPath,
      triangles: built.triangles,
      notes: item.notes,
    };
    const existing = index.get(item.assetId);
    if (existing === undefined) {
      index.set(item.assetId, registry.assets.length);
      registry.assets.push(entry);
    } else {
      registry.assets[existing] = entry;
    }

    const catalogEntry = {
      assetId: item.assetId,
      kind,
      runtimePath: item.runtimePath,
      sourceUrl: "project-original",
      creator: "THE LAST ECHO",
      licence: licenseRecordId === "project-original" ? "project-original" : "project-original (self-authored)",
      licenceUrl: "project-original",
      triangles: built.triangles,
      sizeMeters: size,
      textureCapPixels: 512,
      colliderPath,
      bytes: built.bytes,
      notes: item.notes,
    };
    const catalogIndex = catalog.items.findIndex((candidate) => candidate["assetId"] === item.assetId);
    if (catalogIndex === -1) catalog.items.push(catalogEntry);
    else catalog.items[catalogIndex] = catalogEntry;

    if (item.proof) {
      const proofPath = resolve(REPO_ROOT, item.proof);
      mkdirSync(dirname(proofPath), { recursive: true });
      writeFileSync(
        proofPath,
        `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Licence record ${item.licenseRecordId}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem}</style></head>
<body>
<h1>${item.licenseRecordId}</h1>
<p><strong>Asset:</strong> ${item.assetId}<br>
<strong>Runtime path:</strong> ${item.runtimePath}<br>
<strong>Origin:</strong> self-authored for THE LAST ECHO. No third-party geometry, no third-party texture.<br>
<strong>Generated by:</strong> tools/assets/src/build-site-kit.ts (<code>pnpm build:site-kit</code>), deterministic.<br>
<strong>Materials:</strong> graded from this project's own library materials (mat.fabric.canvas, mat.steel.rusty), which carry their own CC0 records.<br>
<strong>Redistribution:</strong> project original, ships with the game.</p>
<p>No external licence applies. This page exists so the audit has a record rather than an exemption.</p>
</body></html>
`,
      );
    }
    console.log(`ok   ${item.assetId} — ${built.triangles} tris, ${size.join(" x ")} m, ${(built.bytes / 1024).toFixed(0)} KB`);
  }

  writeFileSync(REGISTRY_PATH, `${JSON.stringify(registry, null, 2)}\n`);
  writeFileSync(CATALOG_PATH, `${JSON.stringify(catalog, null, 2)}\n`);
  void existsSync;
};

await main();
