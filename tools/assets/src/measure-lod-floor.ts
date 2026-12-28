/**
 * Measures how far each mesh can actually be decimated.
 *
 * The LOD builder stops when a tier cannot save 20 percent, which leaves the
 * question open: is the mesh a topology dead end, or did the builder give up too
 * early? This pushes the simplifier as far as the same error bound allows and
 * records the floor in triangles. The audit then separates a mesh that cannot go
 * lower from one that simply has no L2 yet, and still fails anything whose floor
 * is more than 1.5x its budget: that is a mesh that needs a different strategy,
 * not a topology limit.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune, simplify, weld } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const REGISTRY = "assets/manifests/asset-registry.json";
const OUT = "assets/manifests/lod-floor.json";
const MAX_ERROR = 0.1;

interface Entry {
  readonly assetId: string;
  readonly kind: string;
  readonly status: string;
  readonly runtimePath: string;
  readonly triangles?: number;
  readonly lods?: readonly { readonly level: number; readonly triangles: number }[];
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

const count = (document: ReturnType<typeof io.read> extends Promise<infer T> ? T : never): number => {
  let total = 0;
  for (const mesh of (document as any).getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const indices = primitive.getIndices();
      const position = primitive.getAttribute("POSITION");
      total += Math.floor((indices ? indices.getCount() : position?.getCount() ?? 0) / 3);
    }
  }
  return total;
};

const main = async (): Promise<void> => {
  await MeshoptSimplifier.ready;
  const registry = JSON.parse(readFileSync(resolve(REPO_ROOT, REGISTRY), "utf8")) as { assets: readonly Entry[] };
  const previous = existsSync(resolve(REPO_ROOT, OUT))
    ? (JSON.parse(readFileSync(resolve(REPO_ROOT, OUT), "utf8")) as { floors: Record<string, number> }).floors
    : {};
  const floors: Record<string, number> = { ...previous };
  const only = process.argv.find((value) => value.startsWith("--only="))?.slice("--only=".length);

  for (const entry of registry.assets) {
    if (entry.status !== "ready") continue;
    if (entry.kind !== "prop" && entry.kind !== "env") continue;
    if (floors[entry.assetId] !== undefined && !only) continue;
    if (only && !entry.assetId.includes(only)) continue;
    const hasL2 = (entry.lods ?? []).some((lod) => lod.level === 2);
    if (hasL2) continue;
    const source = resolve(REPO_ROOT, entry.runtimePath);
    if (!existsSync(source)) continue;
    const before = entry.triangles ?? 0;
    let best = before;
    for (const ratio of [0.02, 0.005, 0.001]) {
      const document = await io.read(source);
      await document.transform(
        weld(),
        simplify({ simplifier: MeshoptSimplifier, ratio, error: MAX_ERROR }),
        dedup(),
        prune(),
      );
      const after = count(document);
      if (after > 0 && after < best) best = after;
    }
    floors[entry.assetId] = best;
    console.log(`${entry.assetId}: ${before} -> floor ${best}`);
  }

  writeFileSync(resolve(REPO_ROOT, OUT), `${JSON.stringify({ maxError: MAX_ERROR, floors }, null, 2)}\n`);
  console.log(`${OUT}: ${Object.keys(floors).length} meshes measured`);
};

await main();
