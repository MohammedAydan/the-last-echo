// Axis-aligned box collider for a prop: base on y = 0, centred on the footprint.
//
//   node tools/assets/scripts/make-box-collider.mjs <in.glb> <out.glb>
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [inPath, outPath] = process.argv.slice(2);
const src = await io.read(inPath);
const prim = src.getRoot().listMeshes()[0].listPrimitives()[0];
const P = prim.getAttribute("POSITION").getArray();
let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
for (let i = 0; i < P.length; i += 3) {
  minX = Math.min(minX, P[i]); maxX = Math.max(maxX, P[i]);
  minY = Math.min(minY, P[i + 1]); maxY = Math.max(maxY, P[i + 1]);
  minZ = Math.min(minZ, P[i + 2]); maxZ = Math.max(maxZ, P[i + 2]);
}
const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
const hx = (maxX - minX) / 2, hy = maxY - minY, hz = (maxZ - minZ) / 2;

const doc = new (await import("@gltf-transform/core")).Document();
const buffer = doc.createBuffer();
const pos = [];
const idx = [];
const corners = [
  [-hx, 0, -hz], [hx, 0, -hz], [hx, hy, -hz], [-hx, hy, -hz],
  [-hx, 0, hz], [hx, 0, hz], [hx, hy, hz], [-hx, hy, hz],
];
for (const c of corners) pos.push(c[0], c[1], c[2]);
for (const f of [[0, 1, 2], [0, 2, 3], [5, 4, 7], [5, 7, 6], [4, 0, 3], [4, 3, 7], [1, 5, 6], [1, 6, 2], [3, 2, 6], [3, 6, 7], [4, 5, 1], [4, 1, 0]]) idx.push(...f);

const pAcc = doc.createAccessor().setType("VEC3").setArray(new Float32Array(pos)).setBuffer(buffer);
const iAcc = doc.createAccessor().setType("SCALAR").setArray(new Uint16Array(idx)).setBuffer(buffer);
const mat = doc.createMaterial("collider").setBaseColorFactor([1, 1, 1, 0]).setAlphaMode("BLEND");
const mesh = doc.createMesh("collider").addPrimitive(doc.createPrimitive().setAttribute("POSITION", pAcc).setIndices(iAcc).setMaterial(mat));
doc.createScene("collider").addChild(doc.createNode("collider").setMesh(mesh));
await io.write(outPath, doc);
console.log(`${outPath}: ${(hx * 2).toFixed(3)} x ${hy.toFixed(3)} x ${(hz * 2).toFixed(3)} m at x=${cx.toFixed(3)} z=${cz.toFixed(3)}`);
