// Vertex-clustering decimation for photogrammetry scans.
//
//   node tools/assets/scripts/cluster-decimate.mjs <in.glb> <out.glb> <targetTris>
//
// meshopt's simplifier gives up on a raw scan around 10% of its triangles
// because the surface is thousands of disconnected shells with border edges
// everywhere. Clustering does not care about topology: it snaps vertices to a
// grid, averages each cell, and drops the triangles that collapse. Colours and
// UVs come along as averages, so the scan keeps its own look.
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { prune } from "@gltf-transform/functions";

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [inP, outP, targetArg] = process.argv.slice(2);
const target = Number(targetArg);
const doc = await io.read(inP);
const root = doc.getRoot();
const prim = root.listMeshes()[0].listPrimitives()[0];
const pos = prim.getAttribute("POSITION");
const nrm = prim.getAttribute("NORMAL");
const uv = prim.getAttribute("TEXCOORD_0");
const idx = prim.getIndices();
const P = pos.getArray();
const N = nrm ? nrm.getArray() : null;
const U = uv ? uv.getArray() : null;
const I = idx.getArray();

const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k += 1) { mn[k] = Math.min(mn[k], P[i+k]); mx[k] = Math.max(mx[k], P[i+k]); }
const span = Math.max(mx[0]-mn[0], mx[1]-mn[1], mx[2]-mn[2]);

const cluster = (cell) => {
  const map = new Map();
  const cellOf = new Int32Array(P.length / 3);
  let n = 0;
  for (let v = 0; v < P.length / 3; v += 1) {
    const gx = Math.floor((P[v*3]-mn[0])/cell), gy = Math.floor((P[v*3+1]-mn[1])/cell), gz = Math.floor((P[v*3+2]-mn[2])/cell);
    const key = `${gx},${gy},${gz}`;
    let id = map.get(key);
    if (id === undefined) { id = n++; map.set(key, id); }
    cellOf[v] = id;
  }
  const acc = new Float64Array(n * 3), accN = N ? new Float64Array(n * 3) : null, accU = U ? new Float64Array(n * 2) : null;
  const count = new Int32Array(n);
  for (let v = 0; v < P.length / 3; v += 1) {
    const id = cellOf[v];
    count[id] += 1;
    for (let k = 0; k < 3; k += 1) acc[id*3+k] += P[v*3+k];
    if (accN) for (let k = 0; k < 3; k += 1) accN[id*3+k] += N[v*3+k];
    if (accU) for (let k = 0; k < 2; k += 1) accU[id*2+k] += U[v*2+k];
  }
  const outP = new Float32Array(n * 3), outN = accN ? new Float32Array(n * 3) : null, outU = accU ? new Float32Array(n * 2) : null;
  for (let id = 0; id < n; id += 1) {
    const c = count[id] || 1;
    for (let k = 0; k < 3; k += 1) outP[id*3+k] = acc[id*3+k]/c;
    if (outN) {
      const x = accN[id*3]/c, y = accN[id*3+1]/c, z = accN[id*3+2]/c;
      const l = Math.hypot(x, y, z) || 1;
      outN[id*3] = x/l; outN[id*3+1] = y/l; outN[id*3+2] = z/l;
    }
    if (outU) for (let k = 0; k < 2; k += 1) outU[id*2+k] = accU[id*2+k]/c;
  }
  const outI = [];
  for (let i = 0; i < I.length; i += 3) {
    const a = cellOf[I[i]], b = cellOf[I[i+1]], c = cellOf[I[i+2]];
    if (a === b || b === c || a === c) continue;
    outI.push(a, b, c);
  }
  return { outP, outN, outU, outI };
};

let cell = span / 96;
let result = cluster(cell);
while (result.outI.length / 3 > target && cell < span) {
  cell *= 1.25;
  result = cluster(cell);
}

pos.setArray(result.outP);
if (result.outN) nrm.setArray(result.outN);
if (result.outU) uv.setArray(result.outU);
idx.setArray(new Uint32Array(result.outI));
await doc.transform(prune());
await io.write(outP, doc);
console.log(`${outP}: ${I.length/3} -> ${result.outI.length/3} tris (cell ${cell.toFixed(4)} m)`);
