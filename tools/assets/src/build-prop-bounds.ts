/**
 * Bake every prop's collider size into the manifest the runtime already loads.
 *
 * A prop had no collider because nothing in the runtime could find out how big
 * it was: the size lived in `assets/manifests/asset-index.csv`, which the game
 * never fetches, and in no other place a boot could reach. The consequence was
 * measured — a player walked through `boulder_01` from z 4.5 to z 12.17 — and it
 * is the same defect as the hand-written colliders, one layer down: the world's
 * geometry was described somewhere the world does not read.
 *
 * So this reads each asset's shipped GLB and writes three fields onto its
 * registry entry:
 *
 *   bounds        the size in metres, in the asset's own frame
 *   boundsCentre  where the middle of that box is in the asset's frame
 *   boundsFrom    the file it was measured from, and its sha256
 *
 * `boundsCentre` is not padding. The pipeline rebakes an origin to the footprint
 * with the base at y = 0, so a rock's box centre is 0.6 m above its origin, and a
 * box centred on the entity would float above it.
 *
 * The measurement is exact and cheap: glTF requires `min` and `max` on a POSITION
 * accessor, so the union of those is the mesh's bounding box without decoding a
 * single vertex.
 *
 * `--check` recomputes everything and fails on any difference, which is what stops
 * a model that changed size from keeping its old collider. It also fails when a
 * prop placed in a level has no bounds, and when a prop category has no surface
 * decision — the two holes a runtime warning would leave open.
 *
 * Run: pnpm build:prop-bounds          (write)
 *      pnpm build:prop-bounds --check  (CI)
 */
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { propCategoryOf, propSurfaceFor } from "@echo/shared-contracts";
import assetRegistrySchema from "@echo/shared-contracts/schemas/asset-registry.schema.json" with { type: "json" };

import { isArmBone } from "./arm-bones.js";
import { generatedAssetIds } from "@echo/masonry";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const REGISTRY = "assets/manifests/asset-registry.json";

interface RegistryEntry {
  assetId: string;
  kind: string;
  runtimePath: string;
  bounds?: readonly [number, number, number];
  boundsCentre?: readonly [number, number, number];
  boundsFrom?: { path: string; sha256: string };
  boundsParts?: readonly BoundsPart[];
  [key: string]: unknown;
}

interface Registry {
  schemaVersion: number;
  assets: RegistryEntry[];
}

interface Measurement {
  readonly size: readonly [number, number, number];
  readonly centre: readonly [number, number, number];
  readonly parts: readonly BoundsPart[] | null;
  readonly sha256: string;
  /** Triangles the file ships, which the registry row has to agree with. */
  readonly triangles: number;
}

const round = (value: number): number => Math.round(value * 10000) / 10000;

/** Reads a GLB's JSON chunk. The container is a header, a JSON chunk, then binary. */
const glbJson = (bytes: Buffer): unknown => {
  const magic = bytes.readUInt32LE(0);
  if (magic !== 0x46546c67) throw new Error("not a GLB");
  const length = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + length).toString("utf8")) as unknown;
};

/** The JSON and the binary chunk, for the measurements that need vertices. */
const glbChunks = (bytes: Buffer): { json: unknown; bin: Buffer | null } => {
  const magic = bytes.readUInt32LE(0);
  if (magic !== 0x46546c67) throw new Error("not a GLB");
  const total = bytes.readUInt32LE(8);
  let offset = 12;
  let json: unknown = null;
  let bin: Buffer | null = null;
  while (offset + 8 <= total) {
    const length = bytes.readUInt32LE(offset);
    const type = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (type === 0x4e4f534a) json = JSON.parse(bytes.subarray(start, start + length).toString("utf8")) as unknown;
    if (type === 0x004e4942) bin = bytes.subarray(start, start + length);
    offset = start + length;
  }
  return { json, bin };
};

/**
 * A box that follows part of a shape, in the asset's own frame.
 *
 * A ladder is the reason: its bounding box is 0.96 x 1.33 x 0.50 m and the ladder
 * fills 4 percent of it, so one box per prop is a slab of air with a ladder inside.
 * Slicing the vertices along the long axis and boxing each slice gives a run of
 * boxes that follows the shape, and a body walking into it meets the ladder rather
 * than the space beside it.
 */
interface BoundsPart {
  readonly size: readonly [number, number, number];
  readonly centre: readonly [number, number, number];
}

/** Categories whose shape is nothing like their box, so they get parts. */
const SHAPED_CATEGORIES = new Set(["prop.ladder", "prop.broom", "prop.tool", "prop.bucket"]);

const BAND_HEIGHT = 0.4;
const MIN_PART_EXTENT = 0.03;

interface GltfBufferView {
  buffer?: number;
  byteOffset?: number;
  byteLength?: number;
  byteStride?: number;
}
interface GltfVertexAccessor extends GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType?: number;
  count?: number;
  type?: string;
}

/** Positions of one primitive, in the frame the accessor stores them. */
const readPositions = (gltf: Gltf, bin: Buffer | null, index: number): [number, number, number][] => {
  const accessor = gltf.accessors?.[index] as GltfVertexAccessor | undefined;
  if (accessor === undefined || bin === null) return [];
  if (accessor.componentType !== 5126 || accessor.type !== "VEC3") return [];
  const view = gltf.bufferViews?.[accessor.bufferView ?? -1];
  if (view === undefined) return [];
  const stride = view.byteStride ?? 12;
  const base = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const count = accessor.count ?? 0;
  const out: [number, number, number][] = [];
  for (let i = 0; i < count; i += 1) {
    const at = base + i * stride;
    if (at + 12 > bin.length) break;
    out.push([bin.readFloatLE(at), bin.readFloatLE(at + 4), bin.readFloatLE(at + 8)]);
  }
  return out;
};

/** Every vertex of the model, in the asset's frame, with node transforms applied. */
const worldVertices = (bytes: Buffer): [number, number, number][] => {
  const { json, bin } = glbChunks(bytes);
  const gltf = json as Gltf & { bufferViews?: GltfBufferView[] };
  const out: [number, number, number][] = [];
  const visit = (nodeIndex: number, parent: Matrix): void => {
    const node = gltf.nodes?.[nodeIndex];
    if (node === undefined) return;
    const world = multiply(parent, nodeMatrix(node));
    if (node.mesh !== undefined) {
      const mesh = gltf.meshes?.[node.mesh];
      for (const primitive of mesh?.primitives ?? []) {
        const index = primitive.attributes["POSITION"];
        if (index === undefined) continue;
        for (const position of readPositions(gltf, bin, index)) out.push(applyMatrix(world, position));
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  const scene = gltf.scenes?.[gltf.scene ?? 0];
  for (const root of scene?.nodes ?? (gltf.nodes ?? []).map((_, index) => index)) visit(root, IDENTITY);
  return out;
};

/** Bands of vertices along the long axis, each boxed on its own. */
const measureParts = (bytes: Buffer): readonly BoundsPart[] | null => {
  const vertices = worldVertices(bytes);
  if (vertices.length === 0) return null;
  const lows = [Infinity, Infinity, Infinity];
  const highs = [-Infinity, -Infinity, -Infinity];
  for (const vertex of vertices) {
    for (let axis = 0; axis < 3; axis += 1) {
      lows[axis] = Math.min(lows[axis] ?? Infinity, vertex[axis] ?? 0);
      highs[axis] = Math.max(highs[axis] ?? -Infinity, vertex[axis] ?? 0);
    }
  }
  const extents = [highs[0]! - lows[0]!, highs[1]! - lows[1]!, highs[2]! - lows[2]!];
  // The long axis is the one to slice along: a ladder is tall, a pickaxe is long.
  const axis = extents.indexOf(Math.max(...extents));
  const bands = Math.max(1, Math.ceil((extents[axis] ?? 0) / BAND_HEIGHT));
  const parts: BoundsPart[] = [];
  for (let band = 0; band < bands; band += 1) {
    const from = (lows[axis] ?? 0) + ((extents[axis] ?? 0) * band) / bands;
    const to = (lows[axis] ?? 0) + ((extents[axis] ?? 0) * (band + 1)) / bands;
    const bandLows = [Infinity, Infinity, Infinity];
    const bandHighs = [-Infinity, -Infinity, -Infinity];
    let count = 0;
    for (const vertex of vertices) {
      const value = vertex[axis] ?? 0;
      if (value < from || (band < bands - 1 && value >= to)) continue;
      count += 1;
      for (let a = 0; a < 3; a += 1) {
        bandLows[a] = Math.min(bandLows[a] ?? Infinity, vertex[a] ?? 0);
        bandHighs[a] = Math.max(bandHighs[a] ?? -Infinity, vertex[a] ?? 0);
      }
    }
    if (count === 0) continue;
    const size: [number, number, number] = [0, 0, 0];
    const centre: [number, number, number] = [0, 0, 0];
    for (let a = 0; a < 3; a += 1) {
      size[a] = round((bandHighs[a] ?? 0) - (bandLows[a] ?? 0));
      centre[a] = round(((bandHighs[a] ?? 0) + (bandLows[a] ?? 0)) / 2);
    }
    if (size.some((extent) => extent < MIN_PART_EXTENT)) continue;
    parts.push({ size, centre });
  }
  return parts.length > 1 ? parts : null;
};

interface GltfAccessor {
  count?: number;
  min?: number[];
  max?: number[];
}
interface GltfNode {
  name?: string;
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}
interface GltfPrimitive {
  attributes: Record<string, number>;
  /** Absent on an unindexed primitive, which is drawn in position order. */
  indices?: number;
  /** glTF's default is 4, TRIANGLES; anything else is not three vertices a face. */
  mode?: number;
}

interface Gltf {
  meshes?: { primitives: GltfPrimitive[] }[];
  /** A skinned file draws only the vertices its indices reference. */
  skins?: { joints?: number[] }[];
  accessors?: GltfAccessor[];
  nodes?: GltfNode[];
  scenes?: { nodes?: number[] }[];
  scene?: number;
  bufferViews?: GltfBufferView[];
}

type Matrix = readonly number[];

const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/**
 * Column-major 4x4 multiply, the order glTF stores matrices in: element
 * (row, column) is index `column * 4 + row`, and the translation is the last
 * column. Everything below is one convention, which is the point — the first
 * version of this mixed row-major reads with column-major writes and silently
 * dropped every node translation, so a pier's seven sections measured as one.
 */
const multiply = (a: Matrix, b: Matrix): Matrix => {
  const out = new Array<number>(16).fill(0);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let k = 0; k < 4; k += 1) sum += (a[k * 4 + row] ?? 0) * (b[column * 4 + k] ?? 0);
      out[column * 4 + row] = sum;
    }
  }
  return out;
};

const nodeMatrix = (node: GltfNode): Matrix => {
  if (node.matrix !== undefined && node.matrix.length === 16) return node.matrix;
  const [tx = 0, ty = 0, tz = 0] = node.translation ?? [];
  const [qx = 0, qy = 0, qz = 0, qw = 1] = node.rotation ?? [];
  const [sx = 1, sy = 1, sz = 1] = node.scale ?? [];
  const rotation: Matrix = [
    1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy + qz * qw), 2 * (qx * qz - qy * qw), 0,
    2 * (qx * qy - qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qx * qw), 0,
    2 * (qx * qz + qy * qw), 2 * (qy * qz - qx * qw), 1 - 2 * (qx * qx + qy * qy), 0,
    0, 0, 0, 1,
  ];
  const scale: Matrix = [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, 0, 0, 0, 1];
  const translate: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, tx, ty, tz, 1];
  return multiply(translate, multiply(rotation, scale));
};

const applyMatrix = (m: Matrix, point: readonly [number, number, number]): [number, number, number] => [
  (m[0] ?? 0) * point[0] + (m[4] ?? 0) * point[1] + (m[8] ?? 0) * point[2] + (m[12] ?? 0),
  (m[1] ?? 0) * point[0] + (m[5] ?? 0) * point[1] + (m[9] ?? 0) * point[2] + (m[13] ?? 0),
  (m[2] ?? 0) * point[0] + (m[6] ?? 0) * point[1] + (m[10] ?? 0) * point[2] + (m[14] ?? 0),
];

/**
 * The mesh's bounding box from the POSITION accessors' own min/max.
 *
 * Returns null when the file has no positions or an accessor without them, so a
 * caller reports the asset rather than inventing a size for it.
 */
export const measureGlb = (bytes: Buffer): { size: readonly [number, number, number]; centre: readonly [number, number, number] } | null => {
  const gltf = glbJson(bytes) as Gltf;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let found = 0;
  // The node hierarchy is part of the model. Reading the accessors alone measures
  // the mesh in the frame it was authored in, and a `real_size` node that scales a
  // generator down to its real dimensions then describes a box 1.6x too big — or,
  // for a statue with a 0.01 node scale, an 83 m bounding box on a 0.54 m object.
  // `--check` could not catch it, because it re-measured the same wrong way.
  const visit = (nodeIndex: number, parent: Matrix): void => {
    const node = gltf.nodes?.[nodeIndex];
    if (node === undefined) return;
    const world = multiply(parent, nodeMatrix(node));
    if (node.mesh !== undefined) {
      const mesh = gltf.meshes?.[node.mesh];
      for (const primitive of mesh?.primitives ?? []) {
        const index = primitive.attributes["POSITION"];
        const accessor = index === undefined ? undefined : gltf.accessors?.[index];
        if (accessor?.min === undefined || accessor.max === undefined) continue;
        // The eight corners, transformed, bound the transformed box. Exact for a
        // box under an affine map, and conservative in the general case.
        for (let corner = 0; corner < 8; corner += 1) {
          const point: [number, number, number] = [
            (corner & 1) === 0 ? (accessor.min[0] ?? 0) : (accessor.max[0] ?? 0),
            (corner & 2) === 0 ? (accessor.min[1] ?? 0) : (accessor.max[1] ?? 0),
            (corner & 4) === 0 ? (accessor.min[2] ?? 0) : (accessor.max[2] ?? 0),
          ];
          const placed = applyMatrix(world, point);
          for (let axis = 0; axis < 3; axis += 1) {
            min[axis] = Math.min(min[axis] ?? Infinity, placed[axis] ?? 0);
            max[axis] = Math.max(max[axis] ?? -Infinity, placed[axis] ?? 0);
          }
        }
        found += 1;
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  const scene = gltf.scenes?.[gltf.scene ?? 0];
  const roots = scene?.nodes ?? (gltf.nodes ?? []).map((_, index) => index);
  for (const root of roots) visit(root, IDENTITY);
  // A file with meshes but no nodes still describes something; measure it in its
  // own frame rather than reporting no bounds at all.
  if (found === 0) {
    for (const mesh of gltf.meshes ?? []) {
      for (const primitive of mesh.primitives) {
        const index = primitive.attributes["POSITION"];
        const accessor = index === undefined ? undefined : gltf.accessors?.[index];
        if (accessor?.min === undefined || accessor.max === undefined) continue;
        for (let axis = 0; axis < 3; axis += 1) {
          min[axis] = Math.min(min[axis] ?? Infinity, accessor.min[axis] ?? Infinity);
          max[axis] = Math.max(max[axis] ?? -Infinity, accessor.max[axis] ?? -Infinity);
        }
        found += 1;
      }
    }
  }
  if (found === 0) return null;
  return {
    size: [round((max[0] ?? 0) - (min[0] ?? 0)), round((max[1] ?? 0) - (min[1] ?? 0)), round((max[2] ?? 0) - (min[2] ?? 0))],
    centre: [round(((max[0] ?? 0) + (min[0] ?? 0)) / 2), round(((max[1] ?? 0) + (min[1] ?? 0)) / 2), round(((max[2] ?? 0) + (min[2] ?? 0)) / 2)],
  };
};

/** Indices of one primitive. */
const readIndices = (gltf: Gltf, bin: Buffer | null, index: number): number[] => {
  const accessor = gltf.accessors?.[index] as GltfVertexAccessor | undefined;
  if (accessor === undefined || bin === null) return [];
  const view = gltf.bufferViews?.[accessor.bufferView ?? -1];
  if (view === undefined) return [];
  const componentType = accessor.componentType ?? 5125;
  const size = componentType === 5121 ? 1 : componentType === 5123 ? 2 : 4;
  const base = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const count = accessor.count ?? 0;
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const at = base + i * size;
    if (at + size > bin.length) break;
    out.push(size === 1 ? bin.readUInt8(at) : size === 2 ? bin.readUInt16LE(at) : bin.readUInt32LE(at));
  }
  return out;
};

/**
 * The box of the vertices a skinned mesh actually draws.
 *
 * A skinned GLB keeps every vertex of the body it was cut from in its POSITION
 * accessor and trims only the index buffer, so the accessor's own `min`/`max`
 * describes a whole person for a file that draws two arms. For a skinned asset the
 * drawn vertices are the only honest answer, and a collider built from anything
 * else is a collider for a file that is not there.
 */
/** Reads a numeric accessor as an array of components per vertex. */
const readComponents = (gltf: Gltf, bin: Buffer | null, index: number, components: number): number[][] => {
  const accessor = gltf.accessors?.[index] as GltfVertexAccessor | undefined;
  if (accessor === undefined || bin === null) return [];
  const view = gltf.bufferViews?.[accessor.bufferView ?? -1];
  if (view === undefined) return [];
  const componentType = accessor.componentType ?? 5126;
  const size = componentType === 5121 ? 1 : componentType === 5123 ? 2 : 4;
  const format = componentType === 5126 ? "float" : "uint";
  const base = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const stride = view.byteStride ?? size * components;
  const count = accessor.count ?? 0;
  const out: number[][] = [];
  for (let i = 0; i < count; i += 1) {
    const at = base + i * stride;
    if (at + size * components > bin.length) break;
    const row: number[] = [];
    for (let c = 0; c < components; c += 1) {
      const offset = at + c * size;
      if (format === "float") row.push(bin.readFloatLE(offset));
      else row.push(size === 1 ? bin.readUInt8(offset) : size === 2 ? bin.readUInt16LE(offset) : bin.readUInt32LE(offset));
    }
    out.push(row);
  }
  return out;
};

/**
 * The space a skinned character takes up, which is not the width of its mesh.
 *
 * `bounds` is read by the collision world to build a collider, so it has to mean
 * "how much room does this need", not "how wide is the geometry". A character in
 * bind pose stands with its arms out, and nothing in the game is ever drawn that
 * way: a box measured from it is a box for a pose the player never sees, and 1.86 m
 * across does not fit down a corridor.
 *
 * So the arm-dominated triangles are left out, by the same rule the arms cut uses
 * (arm-bones.ts), and the box that remains is the body. A file that is all arms -
 * `adam_arms.glb`, which is a first-person viewmodel and is never placed - has
 * nothing else to measure, so it keeps its drawn box.
 */
export const colliderBounds = (bytes: Buffer): { size: [number, number, number]; centre: [number, number, number] } | null => {
  const { json, bin } = glbChunks(bytes);
  const gltf = json as Gltf;
  const joints = gltf.skins?.[0]?.joints ?? [];
  if (joints.length === 0) return null;
  const armJoint = joints.map((node) => isArmBone(gltf.nodes?.[node]?.name ?? ""));
  const bodyMin = [Infinity, Infinity, Infinity];
  const bodyMax = [-Infinity, -Infinity, -Infinity];
  const allMin = [Infinity, Infinity, Infinity];
  const allMax = [-Infinity, -Infinity, -Infinity];
  let bodyFound = 0;
  let allFound = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      const positionIndex = primitive.attributes["POSITION"];
      const jointsIndex = primitive.attributes["JOINTS_0"];
      const weightsIndex = primitive.attributes["WEIGHTS_0"];
      if (positionIndex === undefined || jointsIndex === undefined || weightsIndex === undefined) continue;
      if (primitive.indices === undefined) continue;
      const positions = readPositions(gltf, bin, positionIndex);
      const indices = readIndices(gltf, bin, primitive.indices);
      const vertexJoints = readComponents(gltf, bin, jointsIndex, 4);
      const vertexWeights = readComponents(gltf, bin, weightsIndex, 4);
      for (let corner = 0; corner + 2 < indices.length; corner += 3) {
        const a = indices[corner] ?? 0;
        const row = vertexJoints[a];
        const weights = vertexWeights[a];
        let arm = false;
        if (row !== undefined && weights !== undefined) {
          let best = 0;
          for (let slot = 1; slot < 4; slot += 1) {
            if ((weights[slot] ?? 0) > (weights[best] ?? 0)) best = slot;
          }
          arm = armJoint[row[best] ?? 0] === true;
        }
        for (const vertex of [indices[corner] ?? 0, indices[corner + 1] ?? 0, indices[corner + 2] ?? 0]) {
          const point = positions[vertex];
          if (point === undefined) continue;
          for (let axis = 0; axis < 3; axis += 1) {
            allMin[axis] = Math.min(allMin[axis] ?? Infinity, point[axis] ?? 0);
            allMax[axis] = Math.max(allMax[axis] ?? -Infinity, point[axis] ?? 0);
          }
          allFound += 1;
          if (arm) continue;
          for (let axis = 0; axis < 3; axis += 1) {
            bodyMin[axis] = Math.min(bodyMin[axis] ?? Infinity, point[axis] ?? 0);
            bodyMax[axis] = Math.max(bodyMax[axis] ?? -Infinity, point[axis] ?? 0);
          }
          bodyFound += 1;
        }
      }
    }
  }
  const box = (min: number[], max: number[], found: number) => {
    if (found === 0) return null;
    return {
      size: [round((max[0] ?? 0) - (min[0] ?? 0)), round((max[1] ?? 0) - (min[1] ?? 0)), round((max[2] ?? 0) - (min[2] ?? 0))] as [number, number, number],
      centre: [round(((max[0] ?? 0) + (min[0] ?? 0)) / 2), round(((max[1] ?? 0) + (min[1] ?? 0)) / 2), round(((max[2] ?? 0) + (min[2] ?? 0)) / 2)] as [number, number, number],
    };
  };
  return box(bodyMin, bodyMax, bodyFound) ?? box(allMin, allMax, allFound);
};

export const drawnBounds = (bytes: Buffer): { size: [number, number, number]; centre: [number, number, number] } | null => {
  const { json, bin } = glbChunks(bytes);
  const gltf = json as Gltf;
  if ((gltf.skins?.length ?? 0) === 0) return null;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let found = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      const positionIndex = primitive.attributes["POSITION"];
      if (positionIndex === undefined) continue;
      const positions = readPositions(gltf, bin, positionIndex);
      if (positions.length === 0) continue;
      const indices = primitive.indices === undefined ? null : readIndices(gltf, bin, primitive.indices);
      const used = indices === null ? positions.map((_, index) => index) : Array.from(new Set(indices));
      for (const vertex of used) {
        const point = positions[vertex];
        if (point === undefined) continue;
        for (let axis = 0; axis < 3; axis += 1) {
          min[axis] = Math.min(min[axis] ?? Infinity, point[axis] ?? 0);
          max[axis] = Math.max(max[axis] ?? -Infinity, point[axis] ?? 0);
        }
        found += 1;
      }
    }
  }
  if (found === 0) return null;
  return {
    size: [round((max[0] ?? 0) - (min[0] ?? 0)), round((max[1] ?? 0) - (min[1] ?? 0)), round((max[2] ?? 0) - (min[2] ?? 0))],
    centre: [round(((max[0] ?? 0) + (min[0] ?? 0)) / 2), round(((max[1] ?? 0) + (min[1] ?? 0)) / 2), round(((max[2] ?? 0) + (min[2] ?? 0)) / 2)],
  };
};

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

const sameParts = (a: readonly BoundsPart[] | undefined, b: readonly BoundsPart[] | null): boolean => {
  if (b === null) return a === undefined;
  if (a === undefined || a.length !== b.length) return false;
  return a.every((part, index) => {
    const other = b[index];
    if (other === undefined) return false;
    return sameTriple(part.size, other.size) && sameTriple(part.centre, other.centre);
  });
};

const sameTriple = (a: readonly [number, number, number] | undefined, b: readonly [number, number, number]): boolean =>
  a !== undefined && a.length === 3 && a.every((value, index) => Math.abs(value - (b[index] ?? 0)) < 1e-6);

/**
 * Whether a GLB declares any mesh at all.
 *
 * A clip container is a GLB with a skeleton and animation tracks and no mesh, so
 * it cannot have a POSITION accessor and cannot have bounds. That is the asset
 * being what it is, not a defect: the check below is for meshes, and an asset with
 * no mesh is out of its scope rather than failing it.
 */
const declaresMesh = (bytes: Buffer): boolean => {
  const gltf = glbJson(bytes) as { meshes?: unknown[] };
  return (gltf.meshes?.length ?? 0) > 0;
};

const measure = (entry: RegistryEntry): Measurement | { error: string } | { skip: string } => {
  const path = entry.runtimePath;
  if (!path.endsWith(".glb")) return { error: "not a GLB" };
  const bytes = readFileSync(resolve(REPO_ROOT, path));
  const box = colliderBounds(bytes) ?? drawnBounds(bytes) ?? measureGlb(bytes);
  if (box === null) {
    // No mesh: out of scope. Meshes but no POSITION range: a real defect.
    if (!declaresMesh(bytes)) return { skip: "no mesh" };
    return { error: "no POSITION accessor with min/max" };
  }
  const category = propCategoryOf(entry.assetId);
  const parts = SHAPED_CATEGORIES.has(category) ? measureParts(bytes) : null;
  return { size: box.size, centre: box.centre, parts, sha256: sha256(bytes), triangles: trianglesOf(bytes) };
};


/**
 * Triangles a GLB actually ships.
 *
 * The registry's `triangles` is what every budget in the project multiplies by
 * the placed count, and it was never verified against the file. `prop.crate.
 * military_02` claimed 3,995 and shipped 7,990 - exactly double, the signature of
 * a row left behind by a rebuild - and the number looked entirely reasonable
 * while every total built on it was half of nothing.
 *
 * Counted the way a renderer counts: index count over three, or positions over
 * three when a primitive is unindexed.
 */
const trianglesOf = (bytes: Buffer): number => {
  const { json } = glbChunks(bytes);
  const gltf = json as Gltf;
  let total = 0;
  for (const mesh of gltf.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      // Only TRIANGLES counts as triangles. A strip or a fan over the same vertex
      // buffer is a different number of faces, and a line or a point is none.
      if ((primitive.mode ?? 4) !== 4) continue;
      const index = primitive.indices;
      const positions = primitive.attributes.POSITION;
      const count =
        index !== undefined
          ? (gltf.accessors?.[index]?.count ?? 0)
          : positions === undefined
            ? 0
            : (gltf.accessors?.[positions]?.count ?? 0);
      total += Math.floor(count / 3);
    }
  }
  return total;
};

/** Every asset id any level places, so a prop with no bounds cannot hide. */
const placedAssetIds = (): { id: string; level: string }[] => {
  const levelsDir = resolve(REPO_ROOT, "levels");
  const found: { id: string; level: string }[] = [];
  for (const group of readdirSync(levelsDir, { withFileTypes: true })) {
    if (!group.isDirectory()) continue;
    for (const file of readdirSync(resolve(levelsDir, group.name))) {
      if (!file.endsWith(".level.json")) continue;
      const level = JSON.parse(readFileSync(resolve(levelsDir, group.name, file), "utf8")) as {
        entities?: { asset?: string }[];
      };
      for (const entity of level.entities ?? []) {
        if (entity.asset !== undefined) found.push({ id: entity.asset, level: `${group.name}/${file}` });
      }
    }
  }
  return found;
};

const main = (): void => {
  const check = process.argv.includes("--check");
  const registryPath = resolve(REPO_ROOT, REGISTRY);
  const registry = JSON.parse(readFileSync(registryPath, "utf8")) as Registry;

  const problems: string[] = [];
  let measured = 0;
  let skipped = 0;
  let unchanged = 0;

  for (const entry of registry.assets) {
    if (!entry.runtimePath.endsWith(".glb")) continue;
    const result = measure(entry);
    if ("skip" in result) {
      skipped += 1;
      continue;
    }
    if ("error" in result) {
      problems.push(`${entry.assetId}: ${result.error}`);
      continue;
    }
    measured += 1;
    // The triangle count is checked before the bounds, because it is the field
    // every budget is built on and the one nothing was verifying.
    if (entry.triangles !== undefined && entry.triangles !== result.triangles) {
      if (check) {
        problems.push(`${entry.assetId}: registry claims ${entry.triangles} triangles, the file ships ${result.triangles}`);
        continue;
      }
      entry.triangles = result.triangles;
    }
    if (
      sameTriple(entry.bounds, result.size)
      && sameTriple(entry.boundsCentre, result.centre)
      && entry.boundsFrom?.sha256 === result.sha256
      && entry.boundsFrom?.path === entry.runtimePath
      && sameParts(entry.boundsParts, result.parts)
    ) {
      unchanged += 1;
      continue;
    }
    if (check) {
      problems.push(
        `${entry.assetId}: bounds are stale — recorded ${JSON.stringify(entry.bounds)} from ${entry.boundsFrom?.sha256?.slice(0, 12) ?? "nothing"}, measured ${JSON.stringify(result.size)} from ${result.sha256.slice(0, 12)}. Run \`pnpm build:prop-bounds\` and commit asset-registry.json in the same commit as the model.`,
      );
      continue;
    }
    entry.bounds = result.size;
    entry.boundsCentre = result.centre;
    entry.boundsFrom = { path: entry.runtimePath, sha256: result.sha256 };
    if (result.parts === null) delete entry.boundsParts;
    else entry.boundsParts = result.parts;
  }

  // The tiers ship their own files, so their rows are verified the same way.
  let tiersMeasured = 0;
  let tiersStale = 0;
  for (const entry of registry.assets) {
    for (const tier of (entry.lods ?? []) as { level: number; runtimePath: string; triangles?: number }[]) {
      if (!tier.runtimePath.endsWith(".glb")) continue;
      const bytes = readFileSync(resolve(REPO_ROOT, tier.runtimePath));
      const actual = trianglesOf(bytes);
      tiersMeasured += 1;
      // A tier that ships the base mesh is not a tier. It costs a draw call, a
      // file and a texture set to save nothing the player can measure, and the
      // row looks correct because it is a real measurement of a file that should
      // never have been built: `prop.broom.wooden_01` L1 shipped exactly its
      // base's 2,929 triangles. Checked in both modes, because this is a defect
      // rather than a stale number.
      const baseTriangles = typeof entry.triangles === "number" ? entry.triangles : undefined;
      if (baseTriangles !== undefined && actual >= baseTriangles) {
        problems.push(
          `${entry.assetId} L${tier.level}: ships ${actual} triangles against a base of ${baseTriangles}, so it is not a lighter tier`,
        );
      }
      if (tier.triangles === undefined || tier.triangles === actual) continue;
      tiersStale += 1;
      if (check) {
        problems.push(`${entry.assetId} L${tier.level}: registry claims ${tier.triangles} triangles, the file ships ${actual}`);
        continue;
      }
      tier.triangles = actual;
    }
  }

  // A prop a level places with no bounds has no collider, and a warning at
  // runtime is a message nobody reads. A red check is a decision someone makes.
  // A generated asset has no registry row on purpose: the kit builds it in code,
  // so the level places an id the registry was never asked to describe. Reading
  // the registry alone would call that a hole, which is the check being wrong
  // rather than the level.
  const generated = new Set(generatedAssetIds());
  const byId = new Map(registry.assets.map((entry) => [entry.assetId, entry]));
  for (const placed of placedAssetIds()) {
    if (generated.has(placed.id)) continue;
    const entry = byId.get(placed.id);
    if (entry === undefined) {
      problems.push(`${placed.level}: places "${placed.id}", which the registry does not describe`);
      continue;
    }
    if (entry.kind !== "prop" && entry.kind !== "env") continue;
    if (entry.bounds === undefined && check) problems.push(`${placed.level}: prop "${placed.id}" has no bounds, so it has no collider`);
  }

  // And a prop category with no surface decision is the same hole one level up.
  const categories = new Set(placedAssetIds().map((placed) => propCategoryOf(placed.id)));
  for (const category of [...categories].sort()) {
    if (propSurfaceFor(`${category}.x`) === null) {
      problems.push(`category "${category}" has no surface decision in PROP_CATEGORY_SURFACES`);
    }
  }

  // The generator validates the shape of what it writes against the schema the
  // project loads it with. A field added here and not there is a registry the game
  // rejects at boot, and that is exactly what happened once: `boundsParts` was
  // written for 24 assets while the schema still said `additionalProperties: false`.
  // This is not full validation — types and ranges are the test suite's job — but it
  // is the check that a generator can run on its own output before shipping it.
  const declared = new Set(Object.keys((assetRegistrySchema as { properties: { assets: { items: { properties: Record<string, unknown> } } } }).properties.assets.items.properties));
  const written = new Set<string>();
  for (const entry of registry.assets) for (const key of Object.keys(entry)) written.add(key);
  for (const key of written) {
    if (!declared.has(key)) problems.push(`field "${key}" is written to the registry but the schema does not declare it`);

  if (problems.length > 0) {
    console.error(`${problems.length} problem(s):`);
    for (const problem of problems) console.error(`  ${problem}`);
    process.exit(1);
  }

  }

  if (check) {
    // The tier count is reported so a run that measured nothing looks different
    // from a run that measured everything and found it correct. A check that
    // passes because it had nothing to check is not a check.
    console.log(`${skipped} GLB assets skipped (no mesh), ${measured} GLB assets measured, ${unchanged} already correct, 0 stale, ${tiersMeasured} tiers measured, 0 stale, ${categories.size} prop categories classified`);
    return;
  }

  writeFileSync(registryPath, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
  console.log(`${measured} GLB assets measured (${unchanged} already correct), ${tiersMeasured} tiers measured (${tiersStale} refreshed) written to ${REGISTRY}`);
  console.log(`${categories.size} prop categories classified: ${[...categories].sort().join(", ")}`);
};

// Importable: the collider rule has a test, and a test that runs `main()` would
// rewrite the registry it is checking.
const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) main();
