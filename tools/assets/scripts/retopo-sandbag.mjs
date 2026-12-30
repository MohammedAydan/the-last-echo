// Simplifies a sandbag variant to a stated triangle budget and writes it back.
//
//   node tools/assets/scripts/retopo-sandbag.mjs <in.glb> <out.glb> <targetTriangles>
//
// The simplifier is the one the LOD build already uses (meshoptimizer through
// gltf-transform), so a base and its tiers are simplified by one algorithm. The
// error budget widens only as far as it must to reach the target, and the
// achieved count is printed rather than assumed.
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { cloneDocument, dedup, prune, simplify, weld } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";

const [inPath, outPath, targetArg = "350"] = process.argv.slice(2);
const target = Number(targetArg);

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(inPath);

const triangles = (d) => {
  let n = 0;
  for (const mesh of d.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const indices = prim.getIndices();
      n += (indices ? indices.getCount() : prim.getAttribute("POSITION").getCount()) / 3;
    }
  }
  return Math.round(n);
};

const before = triangles(doc);
await MeshoptSimplifier.ready;

let after = before;
for (const error of [0.001, 0.005, 0.01, 0.02, 0.05, 0.1]) {
  const working = cloneDocument(doc);
  await working.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: target / before, error }), dedup(), prune());
  after = triangles(working);
  if (after <= target) {
    await io.write(outPath, working);
    console.log(`${inPath}: ${before} -> ${after} triangles (error ${error}), written to ${outPath}`);
    process.exit(0);
  }
}

console.error(`${inPath}: could not reach ${target}; the mesh stops at ${after} triangles`);
process.exitCode = 1;
