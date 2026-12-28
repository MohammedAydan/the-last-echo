// Import a third-party sack scan: dequantise, decompress, strip the KTX2
// textures (the runtime cannot decode Basis) and hang our own hessian on it.
//
//   node tools/assets/scripts/import-sack-scan.mjs <in.glb> <material.glb> <out.glb>
import { NodeIO, getBounds } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dequantize, prune, simplify, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const [inPath, matPath, outPath] = process.argv.slice(2);

const doc = await io.read(inPath);
await doc.transform(dequantize());
const root = doc.getRoot();

const matDoc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(matPath);
const src = matDoc.getRoot().listMaterials()[0];
for (const t of root.listTextures()) t.dispose();
for (const m of root.listMaterials()) m.dispose();
const buf = root.listBuffers()[0] ?? doc.createBuffer();
// the material lives in another document, so its textures come across by bytes
const swap = new Map();
for (const t of matDoc.getRoot().listTextures()) {
  const copy = doc.createTexture(t.getName())
    .setImage(t.getImage())
    .setMimeType(t.getMimeType());
  swap.set(t, copy);
}
const mat = doc.createMaterial(src.getName())
  .setBaseColorFactor(src.getBaseColorFactor())
  .setMetallicFactor(src.getMetallicFactor())
  .setRoughnessFactor(src.getRoughnessFactor())
  .setDoubleSided(src.getDoubleSided());
if (src.getBaseColorTexture()) mat.setBaseColorTexture(swap.get(src.getBaseColorTexture()));
if (src.getNormalTexture()) mat.setNormalTexture(swap.get(src.getNormalTexture()));
if (src.getMetallicRoughnessTexture()) mat.setMetallicRoughnessTexture(swap.get(src.getMetallicRoughnessTexture()));
// house style: every embedded texture is JPEG at 1024 max, so five props that
// share the hessian do not carry five copies of a 3.8 MB PNG set
const CAP = Number(process.env.TEX_CAP || 1024);
const TARGET = Number(process.env.DECIMATE || 0);
if (TARGET > 0) {
  // the scan's own LOD1 is 1416 triangles; the prop budget is 800-1200, so
  // collapse it to the budget with a tight error bound and check the shape
  const primNow = root.listMeshes()[0].listPrimitives()[0];
  const now = primNow.getIndices().getCount() / 3;
  await MeshoptSimplifier.ready;
  await doc.transform(
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: TARGET / now, error: 0.02, lockBorder: true }),
  );
}
for (const texture of root.listTextures()) {
  const image = texture.getImage();
  if (!image) continue;
  const meta = await sharp(Buffer.from(image)).metadata();
  const longest = Math.max(meta.width ?? 0, meta.height ?? 0);
  const resized = longest > CAP
    ? sharp(Buffer.from(image)).resize(CAP, CAP, { fit: "inside", kernel: "lanczos3" })
    : sharp(Buffer.from(image));
  const jpeg = await resized.jpeg({ quality: 92 }).toBuffer();
  texture.setImage(new Uint8Array(jpeg)).setMimeType("image/jpeg");
}

const mesh0 = root.listMeshes()[0];
const prim0 = mesh0.listPrimitives()[0];
mesh0.listPrimitives().forEach((p) => { if (p !== prim0) p.dispose(); });
prim0.setMaterial(mat);
mesh0.setName("sack_scan");

// the runtime has no meshopt decoder, so the extension must not be written back
for (const ext of root.listExtensionsUsed()) {
  if (ext.extensionName === "EXT_meshopt_compression") ext.dispose();
}
const scene = root.getDefaultScene() ?? root.listScenes()[0];
const b = getBounds(scene);
console.log("bounds", b.min.map((v) => v.toFixed(3)).join(","), b.max.map((v) => v.toFixed(3)).join(","));
console.log("size", b.max.map((v, i) => (v - b.min[i]).toFixed(3)).join(" x "));
console.log("tris", prim0.getIndices().getCount() / 3);
console.log("attrs", prim0.listSemantics().join(","));
await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(outPath, doc);
console.log("wrote", outPath);
