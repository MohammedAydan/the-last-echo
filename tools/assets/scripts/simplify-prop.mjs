// Lighter tiers for one prop, decimated with meshopt and carrying smaller
// copies of the same maps. Used for props the pipeline's own LOD floor skips
// (under 1,500 triangles) but which ship in numbers: a wall of them is the
// expensive thing, not one of them.
//
//   node tools/assets/scripts/simplify-prop.mjs <in.glb> <out.glb> <budgetTris> [texturePx]
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune, simplify, weld } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

const [inP, outP, budgetArg, texArg] = process.argv.slice(2);
const budget = Number(budgetArg), cap = Number(texArg ?? 256);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(inP);
const total = (d) => d.getRoot().listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((k, p) => k + p.getIndices().getCount() / 3, 0), 0);
const before = total(doc);
await MeshoptSimplifier.ready;
await doc.transform(
  weld(),
  simplify({ simplifier: MeshoptSimplifier, ratio: Math.min(1, budget / before), error: 0.02 }),
  dedup(),
  prune(),
);
for (const tex of doc.getRoot().listTextures()) {
  const img = Buffer.from(tex.getImage());
  tex.setImage(await sharp(img).resize(cap, cap, { fit: "fill" }).jpeg({ quality: 88 }).toBuffer());
}
await io.write(outP, doc);
const after = total(doc);
console.log(outP, `${before} -> ${after} tris`, `${Math.round(doc.getRoot().listTextures().length)} maps at ${cap}px`);
