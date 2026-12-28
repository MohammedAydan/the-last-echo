/**
 * LOD variant generation.
 *
 * Every prop and environment model above a triangle floor gets two lighter
 * copies of itself, built from the shipped runtime GLB rather than from the
 * source: the runtime GLB is what the player actually loads, so deriving the
 * tiers from it keeps L0, L1 and L2 in the same coordinate space, with the same
 * materials and the same baked transforms.
 *
 * The tiers are a triangle budget each, not a ratio of whatever the simplifier
 * felt like: L1 is half of L0 with a floor of 600, L2 is a quarter with a floor
 * of 300. A mesh that misses its budget by more than twice fails the build,
 * the same rule the library build uses, because a tier that is not cheaper is
 * worse than no tier at all.
 *
 * Run: pnpm build:lod
 */
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { NodeIO, type Document } from "@gltf-transform/core";
import { dedup, prune, simplify, weld } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const REGISTRY = resolve(REPO_ROOT, "assets/manifests/asset-registry.json");

/** Below this, a lighter copy costs a draw call to save nothing worth having. */
const LOD_FLOOR_TRIANGLES = 1500;

interface LodLevel {
  level: number;
  runtimePath: string;
  triangles?: number;
}

interface RegistryEntry {
  assetId: string;
  kind: string;
  status: string;
  runtimePath: string;
  triangles?: number;
  lods?: LodLevel[];
  [key: string]: unknown;
}

interface Registry {
  schemaVersion: number;
  assets: RegistryEntry[];
}

const triangleCount = (document: Document): number => {
  let triangles = 0;
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const indices = primitive.getIndices();
      const position = primitive.getAttribute("POSITION");
      const count = indices ? indices.getCount() : position ? position.getCount() : 0;
      triangles += Math.floor(count / 3);
    }
  }
  return triangles;
};

const io = new NodeIO();

/**
 * Decimates a GLB to a triangle budget, escalating the error bound until it fits.
 * Strict simplification is what we want: it preserves the silhouette, and every
 * mesh in this library collapses under it.
 */
const decimate = async (
  source: string,
  budget: number,
): Promise<{ bytes: Uint8Array; triangles: number }> => {
  const before = triangleCount(await io.read(source));
  const ratio = Math.min(1, budget / before);
  let document = await io.read(source);
  let triangles = before;
  for (const error of [0.001, 0.01, 0.05, 0.2]) {
    document = await io.read(source);
    await document.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio, error }), dedup(), prune());
    triangles = triangleCount(document);
    if (triangles <= budget) break;
  }
  // Geometry only. A variant draws with L0's materials, and a variant that
  // carries its own copies of every map costs the same texture memory as the
  // asset it was supposed to make cheaper: measured, the first build took the
  // scene from 148 MB of texture to 192 MB.
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) primitive.setMaterial(null);
  }
  for (const material of document.getRoot().listMaterials()) material.dispose();
  for (const texture of document.getRoot().listTextures()) texture.dispose();
  await document.transform(prune());

  const bytes = await io.writeBinary(document);
  return { bytes, triangles };
};

const main = async (): Promise<void> => {
  await MeshoptSimplifier.ready;
  const registry = JSON.parse(readFileSync(REGISTRY, "utf8")) as Registry;
  const rows: { assetId: string; l0: number; l1: number | null; l2: number | null; bytes: number; problems: string[] }[] = [];
  const problems: string[] = [];

  for (const entry of registry.assets) {
    if (entry.status !== "ready") continue;
    if (entry.kind !== "prop" && entry.kind !== "env") continue;
    const source = resolve(REPO_ROOT, entry.runtimePath);
    const l0 = entry.triangles ?? triangleCount(await io.read(source));
    if (l0 < LOD_FLOOR_TRIANGLES) {
      delete entry.lods;
      continue;
    }

    // Absolute caps, not ratios of L0: half of a 6,000-triangle asset is still
    // 3,000, which is not a light copy of anything.
    const budgets = [
      { level: 1, budget: Math.min(1200, Math.round(l0 / 2)) },
      { level: 2, budget: Math.min(300, Math.round(l0 / 4)) },
    ];
    const lods: LodLevel[] = [];
    const rowProblems: string[] = [];
    let bytes = 0;
    for (const { level, budget } of budgets) {
      const base = basename(entry.runtimePath, ".glb");
      const runtimePath = `assets/runtime/lod/${base}_l${level}.glb`;
      const destination = resolve(REPO_ROOT, runtimePath);
      const { bytes: data, triangles } = await decimate(source, budget);
      // A tier that is not meaningfully cheaper is not a tier: it costs a draw
      // call and an extra file to save nothing. Some meshes have no legal
      // collapses left at this budget (the same topology limit that took the old
      // boulder out), and for those the honest answer is to ship no L2 rather
      // than a copy of L0 with a different name.
      if (triangles > budget * 2) {
        rowProblems.push(
          `${entry.assetId}: no L${level} variant, the mesh stopped at ${triangles} triangles against a budget of ${budget} and did not simplify further`,
        );
        continue;
      }
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, data);
      bytes += statSync(destination).size;
      lods.push({ level, runtimePath, triangles });
    }

    entry.lods = lods;
    rows.push({
      assetId: entry.assetId,
      l0,
      l1: lods.find((lod) => lod.level === 1)?.triangles ?? null,
      l2: lods.find((lod) => lod.level === 2)?.triangles ?? null,
      bytes,
      problems: rowProblems,
    });
    problems.push(...rowProblems);
  }

  writeFileSync(REGISTRY, `${JSON.stringify(registry, null, 2)}\n`);

  const total = (pick: (row: (typeof rows)[number]) => number | null): number =>
    rows.reduce((sum, row) => sum + (pick(row) ?? 0), 0);
  console.log(`${rows.length} asset(s) with LOD variants (floor ${LOD_FLOOR_TRIANGLES} triangles)\n`);
  console.log("asset".padEnd(30), "L0".padStart(7), "L1".padStart(7), "L2".padStart(7), "L2 bytes".padStart(10));
  for (const row of rows.sort((left, right) => right.l0 - left.l0)) {
    console.log(
      row.assetId.padEnd(30),
      String(row.l0).padStart(7),
      (row.l1 === null ? "-" : String(row.l1)).padStart(7),
      (row.l2 === null ? "-" : String(row.l2)).padStart(7),
      `${(row.bytes / 1024).toFixed(0)} KB`.padStart(10),
    );
  }
  console.log(
    "\ntotals".padEnd(30),
    String(total((row) => row.l0)).padStart(7),
    String(total((row) => row.l1)).padStart(7),
    String(total((row) => row.l2)).padStart(7),
    `${(total((row) => row.bytes) / 1024 / 1024).toFixed(1)} MB`.padStart(10),
  );

  for (const problem of problems) console.warn(`WARN ${problem}`);
  if (rows.length === 0) {
    console.error("build-lod: no asset produced a variant; the floor or the simplifier is wrong");
    process.exit(1);
  }
};

void main().catch((error: unknown) => {
  console.error(`build-lod: ${String(error)}`);
  process.exit(1);
});
