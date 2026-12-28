import { NodeIO } from "@gltf-transform/core";
import sharp from "sharp";
const [matPath, dispPath, out, Ws="4", Hs="1.6", tileS="2", colsS="96", rowsS="40", depthS="0.05"] = process.argv.slice(2);
const W = +Ws, H = +Hs, tile = +tileS, cols = +colsS, rows = +rowsS, depth = +depthS;
const doc = await new NodeIO().read(matPath);
for (const m of doc.getRoot().listMeshes()) m.dispose();
for (const n of doc.getRoot().listNodes()) n.dispose();
for (const s of doc.getRoot().listScenes()) s.dispose();
const material = doc.getRoot().listMaterials()[0];
const { data, info } = await sharp(dispPath).greyscale().resize(512, 512, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
const sample = (u, v) => {
  const x = Math.min(info.width - 1, Math.max(0, Math.floor(((u % 1) + 1) % 1 * info.width)));
  const y = Math.min(info.height - 1, Math.max(0, Math.floor(((v % 1) + 1) % 1 * info.height)));
  return data[y * info.width + x] / 255;
};
const positions = [], normals = [], uvs = [], indices = [];
for (let r = 0; r <= rows; r += 1) {
  for (let c = 0; c <= cols; c += 1) {
    const u = c / cols, v = r / rows;
    const x = (u - 0.5) * W, y = v * H;
    const tu = x / tile, tv = y / tile;
    positions.push(x, y, sample(tu, tv) * depth);
    normals.push(0, 0, 1);
    uvs.push(tu, tv);
  }
}
for (let r = 0; r < rows; r += 1) {
  for (let c = 0; c < cols; c += 1) {
    const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
    indices.push(a, b, e, a, e, d);
  }
}
const buf = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
const prim = doc.createPrimitive()
  .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array(positions)).setBuffer(buf))
  .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(new Float32Array(normals)).setBuffer(buf))
  .setAttribute("TEXCOORD_0", doc.createAccessor().setType("VEC2").setArray(new Float32Array(uvs)).setBuffer(buf))
  .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices)).setBuffer(buf))
  .setMaterial(material);
doc.createScene("scene").addChild(doc.createNode("wall").setMesh(doc.createMesh("wall").addPrimitive(prim)));
await new NodeIO().write(out, doc);
console.log("wrote", out, (indices.length / 3), "tris");
