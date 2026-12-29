// A sandbag pile built from the scanned sack variants.
//
//   node tools/assets/scripts/build-sandbag-pile-scan.mjs <out.glb> <bag.glb>...
//
// Bags are placed in courses, the way a stack of sandbags actually goes down:
// three on the ground, two in the gaps, one on top. Each bag is rotated and
// deformed on its vertices - a groove along the bottom where it sits over the
// bag below, so the courses nest instead of cutting through each other.
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune } from "@gltf-transform/functions";

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [outPath, ...bagPaths] = process.argv.slice(2);

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

// one entry per bag: which variant file, where it lies, how it is turned
const LAYOUT = [
  // clampY: the underside is pressed flat where the bag above rests on it or it
  // rests on the ground; clampZ: the flank is pressed flat against its neighbour
  { v: 0, x: 0.00, y: 0.0, z: -0.275, yaw: 152.5, roll: 0.02, groove: 0.0, clampY: 0.0, clampZ: 0.138 },
  { v: 1, x: 0.01, y: 0.0, z: 0.00, yaw: -8.0, roll: -0.02, groove: 0.0, clampY: 0.0, clampZ: 0.138 },
  { v: 2, x: -0.01, y: 0.0, z: 0.275, yaw: 171.0, roll: 0.01, groove: 0.0, clampY: 0.0, clampZ: 0.138 },
  { v: 3, x: 0.02, y: 0.096, z: -0.138, yaw: 12.0, roll: 0.03, groove: 0.030, clampY: 0.012, clampZ: 0.138 },
  { v: 0, x: -0.02, y: 0.099, z: 0.138, yaw: 196.0, roll: -0.03, groove: 0.030, clampY: 0.012, clampZ: 0.138 },
  { v: 1, x: 0.00, y: 0.192, z: 0.00, yaw: 8.0, roll: 0.02, groove: 0.030, clampY: 0.012, clampZ: 0.2 },
];

const docs = [];
for (const p of bagPaths) docs.push(await io.read(p));

const { Document } = await import("@gltf-transform/core");
// use the first bag's document as the output, so its material, textures and
// sampler come across untouched
const out = await io.read(bagPaths[0]);
const outRoot = out.getRoot();
const scene = outRoot.listScenes()[0] || out.createScene("sandbag_pile");
for (const nd of outRoot.listNodes()) nd.dispose();
for (const m of outRoot.listMeshes()) m.dispose();
const buffer = outRoot.listBuffers()[0];
const mat = outRoot.listMaterials()[0];

const positions = [];
const normals = [];
const uvs = [];
const indices = [];

for (const b of LAYOUT) {
  const d = docs[b.v];
  const prim = d.getRoot().listMeshes()[0].listPrimitives()[0];
  const P = prim.getAttribute("POSITION").getArray();
  const N = prim.getAttribute("NORMAL").getArray();
  const U = prim.getAttribute("TEXCOORD_0").getArray();
  const I = prim.getIndices().getArray();
  const n = P.length / 3;
  const base = positions.length / 3;

  let minZ = Infinity, maxZ = -Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i += 1) {
    minZ = Math.min(minZ, P[i * 3 + 2]); maxZ = Math.max(maxZ, P[i * 3 + 2]);
    maxY = Math.max(maxY, P[i * 3 + 1]);
  }
  const cz = (minZ + maxZ) / 2, hz = (maxZ - minZ) / 2;

  const cy = Math.cos((b.yaw * Math.PI) / 180), sy = Math.sin((b.yaw * Math.PI) / 180);
  for (let i = 0; i < n; i += 1) {
    let x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2] - cz;
    // groove: the bottom lifts over the ridge of the bag underneath, so two
    // courses nest instead of passing through one another
    if (b.groove > 0) {
      const low = 1 - smooth(y / 0.055);
      y += b.groove * low * (1 - (z / hz) * (z / hz));
    }
    // roll about the length axis, then yaw
    const ry = y * Math.cos(b.roll) - z * Math.sin(b.roll);
    const rz = y * Math.sin(b.roll) + z * Math.cos(b.roll);
    const wx = x * cy + rz * sy + b.x;
    let wz = -x * sy + rz * cy + b.z;
    // press the flank flat where it meets its neighbour
    const dz2 = wz - b.z;
    if (Math.abs(dz2) > b.clampZ) wz = b.z + Math.sign(dz2) * b.clampZ;
    // press the underside flat where the bag rests on the ground or the course
    // below it: a sandbag squashes at its contacts, it does not stay round
    const wy = Math.max(ry + b.y, b.clampY);
    positions.push(wx, wy, wz);
    // the normals have to take the same roll and yaw, or a bag turned 180 deg
    // keeps its shading pointing the other way and renders black
    const nx0 = N[i * 3], ny0 = N[i * 3 + 1], nz0 = N[i * 3 + 2];
    const ny = ny0 * Math.cos(b.roll) - nz0 * Math.sin(b.roll);
    const nz = ny0 * Math.sin(b.roll) + nz0 * Math.cos(b.roll);
    normals.push(nx0 * cy + nz * sy, ny, -nx0 * sy + nz * cy);
    uvs.push(U[i * 2], U[i * 2 + 1]);
  }
  for (let i = 0; i < I.length; i += 1) indices.push(I[i] + base);
  console.log(`bag ${b.v} at z=${b.z} y=${b.y}: ${I.length / 3} tris`);
}

let lo = Infinity, hi = -Infinity, ex = 0, ez = 0;
for (let i = 0; i < positions.length; i += 3) {
  lo = Math.min(lo, positions[i + 1]); hi = Math.max(hi, positions[i + 1]);
  ex = Math.max(ex, Math.abs(positions[i])); ez = Math.max(ez, Math.abs(positions[i + 2]));
}
for (let i = 1; i < positions.length; i += 3) positions[i] -= lo;

const pAcc = out.createAccessor().setType("VEC3").setArray(new Float32Array(positions)).setBuffer(buffer);
const nAcc = out.createAccessor().setType("VEC3").setArray(new Float32Array(normals)).setBuffer(buffer);
const uAcc = out.createAccessor().setType("VEC2").setArray(new Float32Array(uvs)).setBuffer(buffer);
const iAcc = out.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices)).setBuffer(buffer);
const mesh = out.createMesh("sandbag_pile");
mesh.addPrimitive(out.createPrimitive().setAttribute("POSITION", pAcc).setAttribute("NORMAL", nAcc).setAttribute("TEXCOORD_0", uAcc).setIndices(iAcc).setMaterial(mat));
scene.addChild(out.createNode("sandbag_pile").setMesh(mesh));

await out.transform(prune(), dedup());
await io.write(outPath, out);
console.log(`wrote ${outPath}: ${indices.length / 3} tris, ${(hi - lo).toFixed(3)} m tall, ${(ex * 2).toFixed(3)} x ${(ez * 2).toFixed(3)} m footprint`);
