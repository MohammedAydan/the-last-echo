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
interface Gltf {
  meshes?: { primitives: { attributes: Record<string, number> }[] }[];
  accessors?: GltfAccessor[];
}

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
  for (const mesh of gltf.meshes ?? []) {
    for (const primitive of mesh.primitives) {
      const index = primitive.attributes["POSITION"];
      const accessor = index === undefined ? undefined : gltf.accessors?.[index];
      if (accessor?.min === undefined || accessor.max === undefined) continue;
      for (let axis = 0; axis < 3; axis += 1) {
        const low = accessor.min[axis] ?? Infinity;
        const high = accessor.max[axis] ?? -Infinity;
        min[axis] = Math.min(min[axis] ?? Infinity, low);
        max[axis] = Math.max(max[axis] ?? -Infinity, high);
      }
      found += 1;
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
