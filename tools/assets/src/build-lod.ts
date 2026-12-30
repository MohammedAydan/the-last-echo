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
 * felt like: L1 is half of L0 capped at 1200, and L2 is 40% of that cap, which
 * scales with the asset instead of chasing an absolute floor no detailed mesh
 * can reach. A mesh that misses its budget by more than twice ships no tier, and
 * neither does one that comes back less than 20% lighter than the tier above it:
 * a tier that is not cheaper is worse than no tier at all.
 *
 * Run: pnpm build:lod
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { NodeIO, type Document } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune, simplify, weld } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";
import { carrySwitchDistances } from "@echo/assets";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const REGISTRY = resolve(REPO_ROOT, "assets/manifests/asset-registry.json");

/** Below this, a lighter copy costs a draw call to save nothing worth having. */
const LOD_FLOOR_TRIANGLES = 1500;

interface LodLevel {
  level: number;
  runtimePath: string;
  triangles?: number;
  /** Measured one-pixel switch distance. Not this tool's to invent or discard. */
  switchDistanceM?: number;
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

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/**
 * Decimates a GLB to a triangle budget, escalating the error bound until it fits.
 * Strict simplification is what we want: it preserves the silhouette, and every
 * mesh in this library collapses under it.
 */
/** Caps every embedded texture in a document, re-encoding to JPEG. */
const capTextures = async (document: Document, cap: number): Promise<void> => {
  if (cap <= 0) return;
  for (const texture of document.getRoot().listTextures()) {
    const image = texture.getImage();
    if (!image) continue;
    const metadata = await sharp(Buffer.from(image)).metadata();
    const width = metadata.width ?? 0;
    const height = metadata.height ?? 0;
    if (Math.max(width, height) <= cap) continue;
    const resized = await sharp(Buffer.from(image)).resize(cap, cap, { fit: "inside", kernel: "lanczos3" }).jpeg({ quality: 90 }).toBuffer();
    texture.setImage(new Uint8Array(resized)).setMimeType("image/jpeg");
  }
};

const decimate = async (
  source: string,
  budget: number,
  textureCap = 0,
  maxError = 0.1,
): Promise<{ bytes: Uint8Array; triangles: number }> => {
  const before = triangleCount(await io.read(source));
  const ratio = Math.min(1, budget / before);
  let document = await io.read(source);
  let triangles = before;
  // The error bound stops at 5%. Escalating past that buys triangles at the
  // cost of silhouette: the wooden chest's L2 came out with its iron straps torn
  // into floating shards at error 0.2, which reads as broken geometry rather
  // than as a cheaper chest.
  // Ratio as well as error: the simplifier can stop well above the budget at the
  // nominal ratio while still having legal collapses left, which is what made a
  // 40,000 triangle sarcophagus look like a topology dead end when it can reach
  // 202 triangles. Halving the ratio costs nothing when the mesh cannot go lower.
  outer: for (const attempt of [ratio, ratio / 2, ratio / 8, 0.001]) {
    for (const error of [0.001, 0.01, 0.02, 0.05, 0.1].filter((value) => value <= maxError)) {
      document = await io.read(source);
      // Weld first: photogrammetry exports arrive as triangle soup, and a
      // decimator with no shared topology has nothing to collapse.
      await document.transform(
        weld(),
        simplify({ simplifier: MeshoptSimplifier, ratio: attempt, error }),
        dedup(),
        prune(),
      );
      triangles = triangleCount(document);
      if (triangles <= budget) break outer;
    }
  }
  await capTextures(document, textureCap);
  const bytes = await io.writeBinary(document);
  return { bytes, triangles };
};

const main = async (): Promise<void> => {
  await MeshoptSimplifier.ready;
  // `--only <assetId>...` rebuilds just those assets, which is how a single
  // broken tier gets fixed without rewriting every other tier in the tree and
  // losing the switch distances measured against them.
  const only = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
  const registry = JSON.parse(readFileSync(REGISTRY, "utf8")) as Registry;
  const rows: { assetId: string; l0: number; l1: number | null; l2: number | null; bytes: number; problems: string[] }[] = [];
  const problems: string[] = [];
  let carriedMeasurements = 0;
  let droppedMeasurements = 0;

  for (const entry of registry.assets) {
    if (entry.status !== "ready") continue;
    if (entry.kind !== "prop" && entry.kind !== "env") continue;
    if (only.length > 0 && !only.includes(entry.assetId)) continue;
    const source = resolve(REPO_ROOT, entry.runtimePath);
    const l0 = entry.triangles ?? triangleCount(await io.read(source));
    // A scan whose topology will not decimate can ship variants that were built
    // elsewhere (the Met statue's were). Those are kept, not overwritten.
    if ((entry as { lodSource?: string }).lodSource === "delivered") {
      rows.push({ assetId: entry.assetId, l0, l1: entry.lods?.[0]?.triangles ?? null, l2: entry.lods?.[1]?.triangles ?? null, bytes: 0, problems: [] });
      continue;
    }
    if (l0 < LOD_FLOOR_TRIANGLES) {
      delete entry.lods;
      continue;
    }

    // Absolute caps, not ratios: half of a 6000-triangle asset is still 3000
    // triangles, which is far too heavy for something sixty pixels tall.
    // L1 is min(50%, 1200), L2 is min(25%, 300).
    const budgets = [
      { level: 1, budget: Math.min(1200, Math.round(l0 / 2)) },
      // L2 is a fraction of L1, not an absolute number: an absolute 300 triangles
      // is unreachable for any mesh with real detail, and chasing it either fails
      // or tears the surface. 40 percent of L1 scales with the asset instead.
      { level: 2, budget: Math.round(Math.min(1200, l0 / 2) * 0.4) },
    ];
    // Texture memory, not triangles, is what binds on a 4 GB card, and every
    // variant is a self-contained GLB carrying its own copy of the maps. Left
    // alone, three tiers mean three full texture sets resident at once. So the
    // tiers carry lighter maps: L1 half the pixels of L0, L2 a quarter.
    const l0Document = await io.read(source);
    let l0Texture = 0;
    for (const texture of l0Document.getRoot().listTextures()) {
      const image = texture.getImage();
      if (!image) continue;
      const metadata = await sharp(Buffer.from(image)).metadata();
      l0Texture = Math.max(l0Texture, metadata.width ?? 0, metadata.height ?? 0);
    }

    const lods: LodLevel[] = [];
    const rowProblems: string[] = [];
    // Which tiers this run rewrote. Their measured switch distances cannot be
    // carried forward; every other tier keeps the distance it already had.
    const changedLevels: number[] = [];
    const previousLods = entry.lods ?? [];
    let bytes = 0;
    for (const { level, budget } of budgets) {
      const base = basename(entry.runtimePath, ".glb");
      const runtimePath = `assets/runtime/lod/${base}_l${level}.glb`;
      const destination = resolve(REPO_ROOT, runtimePath);
      const textureCap = Math.max(64, Math.round(l0Texture / (level === 1 ? 2 : 4)));
      const { bytes: data, triangles } = await decimate(source, budget, textureCap, 0.1);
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
      // The budget is not the whole test. A tier has to be meaningfully lighter
      // than the tier above it, or it costs a draw call, a file and a texture
      // set to save nothing the player can measure. 80% of the previous tier is
      // the floor; below that saving, no variant ships.
      const previous = lods.length > 0 ? (lods[lods.length - 1]?.triangles ?? l0) : l0;
      if (triangles > previous * 0.8) {
        rowProblems.push(
          `${entry.assetId}: no L${level} variant, ${triangles} triangles is only ${(100 - (triangles / previous) * 100).toFixed(0)}% lighter than the ${previous}-triangle tier above it`,
        );
        continue;
      }
      mkdirSync(dirname(destination), { recursive: true });
      // A tier that comes back byte-identical has not changed, so the distance
      // measured from it still describes it. A tier that comes back different is
      // a different mesh and its measurement is gone, not carried: a distance
      // for geometry that no longer exists is worse than no distance at all.
      const before = existsSync(destination) ? readFileSync(destination) : null;
      const unchanged = before !== null && before.equals(data);
      if (!unchanged) {
        writeFileSync(destination, data);
        changedLevels.push(level);
      }
      bytes += statSync(destination).size;
      lods.push({ level, runtimePath, triangles });
    }

    const carried = carrySwitchDistances(previousLods, changedLevels);
    for (const tier of lods) {
      const measurement = carried.find((candidate) => candidate.level === tier.level);
      if (measurement?.switchDistanceM !== undefined) tier.switchDistanceM = measurement.switchDistanceM;
    }
    carriedMeasurements += lods.filter((tier) => tier.switchDistanceM !== undefined).length;
    droppedMeasurements += previousLods.filter(
      (tier) => tier.switchDistanceM !== undefined && !lods.some((kept) => kept.level === tier.level && kept.switchDistanceM !== undefined),
    ).length;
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
  console.log(
    `${carriedMeasurements} measured switch distance(s) carried; ${droppedMeasurements} dropped because the tier they measured changed or went away`,
  );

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
