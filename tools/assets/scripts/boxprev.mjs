import { NodeIO, Document } from "@gltf-transform/core";
const io = new NodeIO();
const [matPath, out, w="2", h="1.2"] = process.argv.slice(2);
const src = await io.read(matPath);
const material = src.getRoot().listMaterials()[0];
const doc = src;
for (const m of doc.getRoot().listMeshes()) m.dispose();
for (const n of doc.getRoot().listNodes()) n.dispose();
for (const sc of doc.getRoot().listScenes()) sc.dispose();
const buf = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
const W = parseFloat(w), H = parseFloat(h), D = 0.35;
const positions = [], normals = [], uvs = [], indices = [];
const faces = [
  { n: [0,0,1], v: [[-W/2,-H/2,D/2],[W/2,-H/2,D/2],[W/2,H/2,D/2],[-W/2,H/2,D/2]] },
  { n: [0,0,-1], v: [[W/2,-H/2,-D/2],[-W/2,-H/2,-D/2],[-W/2,H/2,-D/2],[W/2,H/2,-D/2]] },
  { n: [0,1,0], v: [[-W/2,H/2,D/2],[W/2,H/2,D/2],[W/2,H/2,-D/2],[-W/2,H/2,-D/2]] },
  { n: [0,-1,0], v: [[-W/2,-H/2,-D/2],[W/2,-H/2,-D/2],[W/2,-H/2,D/2],[-W/2,-H/2,D/2]] },
  { n: [1,0,0], v: [[W/2,-H/2,D/2],[W/2,-H/2,-D/2],[W/2,H/2,-D/2],[W/2,H/2,D/2]] },
  { n: [-1,0,0], v: [[-W/2,-H/2,-D/2],[-W/2,-H/2,D/2],[-W/2,H/2,D/2],[-W/2,H/2,-D/2]] },
];
for (const face of faces) {
  const base = positions.length / 3;
  for (const v of face.v) { positions.push(...v); normals.push(...face.n); }
  // one texture repeat per 2 m horizontally, per 1.2 m vertically (tile size is the material's own)
  uvs.push(0,0, W/2,0, W/2,H/1.2, 0,H/1.2);
  indices.push(base, base+1, base+2, base, base+2, base+3);
}
const prim = doc.createPrimitive()
  .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array(positions)).setBuffer(buf))
  .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(new Float32Array(normals)).setBuffer(buf))
  .setAttribute("TEXCOORD_0", doc.createAccessor().setType("VEC2").setArray(new Float32Array(uvs)).setBuffer(buf))
  .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint16Array(indices)).setBuffer(buf))
  .setMaterial(material);
const mesh = doc.createMesh("wall").addPrimitive(prim);
doc.createScene("scene").addChild(doc.createNode("wall").setMesh(mesh));
await io.write(out, doc);
console.log("wrote", out);
