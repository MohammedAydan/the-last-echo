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
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { propCategoryOf, propSurfaceFor } from "@echo/shared-contracts";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const REGISTRY = "assets/manifests/asset-registry.json";

interface RegistryEntry {
  assetId: string;
  kind: string;
  runtimePath: string;
  bounds?: readonly [number, number, number];
  boundsCentre?: readonly [number, number, number];
  boundsFrom?: { path: string; sha256: string };
  [key: string]: unknown;
}

interface Registry {
  schemaVersion: number;
  assets: RegistryEntry[];
}

interface Measurement {
  readonly size: readonly [number, number, number];
  readonly centre: readonly [number, number, number];
  readonly sha256: string;
}

const round = (value: number): number => Math.round(value * 10000) / 10000;

/** Reads a GLB's JSON chunk. The container is a header, a JSON chunk, then binary. */
const glbJson = (bytes: Buffer): unknown => {
  const magic = bytes.readUInt32LE(0);
  if (magic !== 0x46546c67) throw new Error("not a GLB");
  const length = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + length).toString("utf8")) as unknown;
};

interface GltfAccessor {
  min?: number[];
  max?: number[];
}
interface GltfNode {
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}
interface Gltf {
  meshes?: { primitives: { attributes: Record<string, number> }[] }[];
  accessors?: GltfAccessor[];
  nodes?: GltfNode[];
  scenes?: { nodes?: number[] }[];
  scene?: number;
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

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

const sameTriple = (a: readonly [number, number, number] | undefined, b: readonly [number, number, number]): boolean =>
  a !== undefined && a.length === 3 && a.every((value, index) => Math.abs(value - (b[index] ?? 0)) < 1e-6);

const measure = (entry: RegistryEntry): Measurement | { error: string } => {
  const path = entry.runtimePath;
  if (!path.endsWith(".glb")) return { error: "not a GLB" };
  const bytes = readFileSync(resolve(REPO_ROOT, path));
  const box = measureGlb(bytes);
  if (box === null) return { error: "no POSITION accessor with min/max" };
  return { size: box.size, centre: box.centre, sha256: sha256(bytes) };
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
  let unchanged = 0;

  for (const entry of registry.assets) {
    if (!entry.runtimePath.endsWith(".glb")) continue;
    const result = measure(entry);
    if ("error" in result) {
      problems.push(`${entry.assetId}: ${result.error}`);
      continue;
    }
    measured += 1;
    if (
      sameTriple(entry.bounds, result.size)
      && sameTriple(entry.boundsCentre, result.centre)
      && entry.boundsFrom?.sha256 === result.sha256
      && entry.boundsFrom?.path === entry.runtimePath
    ) {
      unchanged += 1;
      continue;
    }
    if (check) {
      problems.push(
        `${entry.assetId}: bounds are stale — recorded ${JSON.stringify(entry.bounds)} from ${entry.boundsFrom?.sha256?.slice(0, 12) ?? "nothing"}, measured ${JSON.stringify(result.size)} from ${result.sha256.slice(0, 12)}`,
      );
      continue;
    }
    entry.bounds = result.size;
    entry.boundsCentre = result.centre;
    entry.boundsFrom = { path: entry.runtimePath, sha256: result.sha256 };
  }

  // A prop a level places with no bounds has no collider, and a warning at
  // runtime is a message nobody reads. A red check is a decision someone makes.
  const byId = new Map(registry.assets.map((entry) => [entry.assetId, entry]));
  for (const placed of placedAssetIds()) {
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

  if (problems.length > 0) {
    console.error(`${problems.length} problem(s):`);
    for (const problem of problems) console.error(`  ${problem}`);
    process.exit(1);
  }

  if (check) {
    console.log(`${measured} GLB assets measured, ${unchanged} already correct, 0 stale, ${categories.size} prop categories classified`);
    return;
  }

  writeFileSync(registryPath, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
  console.log(`${measured} GLB assets measured (${unchanged} already correct) written to ${REGISTRY}`);
  console.log(`${categories.size} prop categories classified: ${[...categories].sort().join(", ")}`);
};

main();
