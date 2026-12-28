// A sandbag is a pillow, not a sphere: a superellipsoid gives the flat sides and
// rounded edges of a hessian sack full of sand, and keeps the triangle count low
// enough for the 86 of them the level places.
//
//   node tools/assets/scripts/build-sandbag.mjs <material.glb> <out.glb> [lengthM] [heightM] [widthM] [u] [v]
import { NodeIO } from "@gltf-transform/core";

const [matPath, outPath, L = "0.55", H = "0.15", W = "0.30", seg = "24", rings = "14", shape = "intact"] = process.argv.slice(2);
const lx = +L / 2, hz = +H / 2, wz = +W / 2;
const N = +seg, R = +rings;
const exponent = 3.2; // boxy with soft edges

const doc = await new NodeIO().read(matPath);
for (const mesh of doc.getRoot().listMeshes()) mesh.dispose();
for (const node of doc.getRoot().listNodes()) node.dispose();
for (const scene of doc.getRoot().listScenes()) scene.dispose();
const material = doc.getRoot().listMaterials()[0];

const positions = [], normals = [], uvs = [], indices = [];
const sp = (t) => Math.sign(Math.sin(t)) * Math.pow(Math.abs(Math.sin(t)), 2 / exponent);
const cp = (t) => Math.sign(Math.cos(t)) * Math.pow(Math.abs(Math.cos(t)), 2 / exponent);
for (let i = 0; i <= R; i += 1) {
  const phi = -Math.PI / 2 + (i / R) * Math.PI;
  for (let j = 0; j <= N; j += 1) {
    const theta = (j / N) * Math.PI * 2;
    const x = cp(phi) * cp(theta), y = sp(phi), z = cp(phi) * sp(theta);
    // Three bags, because a stack of identical pillows reads as potatoes: an
    // intact one, one flattened under the weight above it, and one slumped.
    let px = x * lx, py = y * hz, pz = z * wz;
    if (shape === "compressed") {
      py *= 0.6;
      px *= 1.08; pz *= 1.08;
      py += 0.02 * Math.cos((x + z) * 2.0); // shoulder bulge where it is squeezed
    } else if (shape === "slumped") {
      py *= 0.8;
      px += 0.05 * Math.sin(z * 3.1) * (1 - Math.abs(y));
      pz += 0.04 * Math.cos(x * 4.0) * (1 - Math.abs(y));
      py -= 0.03 * Math.pow(Math.abs(x), 2);
    } else {
      py += 0.012 * Math.cos(x * 6.0) * Math.cos(z * 6.0); // gentle fill bulge
    }
    positions.push(px, py, pz);
    // Approximate normal of a superellipsoid: gradient of |x|^n + |y|^n + |z|^n.
    const g = [Math.sign(x) * Math.pow(Math.abs(x), exponent - 1) / lx, Math.sign(y) * Math.pow(Math.abs(y), exponent - 1) / hz, Math.sign(z) * Math.pow(Math.abs(z), exponent - 1) / wz];
    const len = Math.hypot(...g) || 1;
    normals.push(g[0] / len, g[1] / len, g[2] / len);
    // Weave scale: one texture repeat per 12 cm of bag, so the hessian reads as
    // cloth at arm's length instead of a smooth skin.
    uvs.push((theta / (Math.PI * 2)) * (Math.PI * lx / 0.12), ((phi + Math.PI / 2) / Math.PI) * (Math.PI * hz / 0.12));
  }
}
for (let i = 0; i < R; i += 1) {
  for (let j = 0; j < N; j += 1) {
    const a = i * (N + 1) + j, b = a + 1, c = a + N + 1, d = c + 1;
    indices.push(a, c, b, b, c, d);
  }
}
const buf = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
const prim = doc.createPrimitive()
  .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array(positions)).setBuffer(buf))
  .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(new Float32Array(normals)).setBuffer(buf))
  .setAttribute("TEXCOORD_0", doc.createAccessor().setType("VEC2").setArray(new Float32Array(uvs)).setBuffer(buf))
  .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices)).setBuffer(buf))
  .setMaterial(material);
doc.createScene("scene").addChild(doc.createNode("sandbag").setMesh(doc.createMesh("sandbag").addPrimitive(prim)));
await new NodeIO().write(outPath, doc);
console.log("wrote", outPath, indices.length / 3, "triangles");
