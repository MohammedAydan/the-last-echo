// Bring a photogrammetry scan into the runtime library.
//
//   node tools/assets/scripts/process-scan.mjs <in.glb> <out.glb> <targetLongestMetres> <triBudget>
//
// Bakes the node transform into the vertices, scales to a real size, decimates
// to a triangle budget, caps the textures and rebases the origin to the
// footprint centre with the base on y = 0. The scan keeps its own material:
// photogrammetry carries its detail in the baked albedo, and replacing that
// material erases the object (a lesson from the sandbag).
import { NodeIO, getBounds } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, join, prune, simplify, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

await MeshoptDecoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  "meshopt.decoder": MeshoptDecoder,
  "meshopt.encoder": MeshoptSimplifier,
});
const [inPath, outPath, targetSize, budgetArg] = process.argv.slice(2);
const budget = Number(budgetArg);
const CAP = Number(process.env.TEX_CAP || 1024);

const doc = await io.read(inPath);
const root = doc.getRoot();

// 1. bake the node transform into the vertices
const meshNodes = root.listNodes().filter((n) => n.getMesh());
for (const node of meshNodes) {
  const m = node.getWorldMatrix();
  for (const prim of node.getMesh().listPrimitives()) {
    const pos = prim.getAttribute("POSITION");
    const P = pos.getArray();
    const W = new Float32Array(P.length);
    for (let i = 0; i < P.length; i += 3) {
      const x = P[i], y = P[i + 1], z = P[i + 2];
      W[i] = m[0]*x + m[4]*y + m[8]*z + m[12];
      W[i+1] = m[1]*x + m[5]*y + m[9]*z + m[13];
      W[i+2] = m[2]*x + m[6]*y + m[10]*z + m[14];
    }
    pos.setArray(W);
    const nrm = prim.getAttribute("NORMAL");
    if (nrm) {
      const N = nrm.getArray();
      const outN = new Float32Array(N.length);
      const it = [
        m[5]*m[10]-m[9]*m[6], -(m[4]*m[10]-m[8]*m[6]), m[4]*m[9]-m[8]*m[5],
        -(m[1]*m[10]-m[9]*m[2]), m[0]*m[10]-m[8]*m[2], -(m[0]*m[9]-m[8]*m[1]),
        m[1]*m[6]-m[5]*m[2], -(m[0]*m[6]-m[4]*m[2]), m[0]*m[5]-m[4]*m[1],
      ];
      for (let i = 0; i < N.length; i += 3) {
        const x = it[0]*N[i] + it[3]*N[i+1] + it[6]*N[i+2];
        const y = it[1]*N[i] + it[4]*N[i+1] + it[7]*N[i+2];
        const z = it[2]*N[i] + it[5]*N[i+1] + it[8]*N[i+2];
        const l = Math.hypot(x, y, z) || 1;
        outN[i] = x/l; outN[i+1] = y/l; outN[i+2] = z/l;
      }
      nrm.setArray(outN);
    }
  }
}
for (const n of root.listNodes()) n.setTranslation([0,0,0]).setRotation([0,0,0,1]).setScale([1,1,1]);

// 2. one mesh, one primitive: the scan arrives as ten, and keeping only the
// first would silently throw away nine tenths of the geometry
await doc.transform(join({ keepNamed: false }));
const keep = root.listMeshes()[0];
keep.setName("scan");

// a scan often ships unlit; rebuild the material as standard PBR so the engine
// shades it, keeping the scan's own albedo (that albedo is where its detail is)
for (const material of root.listMaterials()) {
  for (const ext of material.listExtensions()) ext.dispose();
  const base = material.getBaseColorTexture();
  material.setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0).setRoughnessFactor(0.92);
  if (base) material.setBaseColorTexture(base);
  material.setDoubleSided(true);
}

// 3. scale to a real size, then sit it on the ground centred on its footprint
const scene = root.getDefaultScene() ?? root.listScenes()[0];
let b = getBounds(scene);
const size = [b.max[0]-b.min[0], b.max[1]-b.min[1], b.max[2]-b.min[2]];
const s = Number(targetSize) / Math.max(...size);
for (const prim of keep.listPrimitives()) {
  const pos = prim.getAttribute("POSITION");
  const P = pos.getArray();
  for (let i = 0; i < P.length; i += 3) { P[i] *= s; P[i+1] *= s; P[i+2] *= s; }
  pos.setArray(P);
}
b = getBounds(scene);
const cx = (b.min[0]+b.max[0])/2, cz = (b.min[2]+b.max[2])/2;
for (const prim of keep.listPrimitives()) {
  const pos = prim.getAttribute("POSITION");
  const P = pos.getArray();
  for (let i = 0; i < P.length; i += 3) { P[i] -= cx; P[i+1] -= b.min[1]; P[i+2] -= cz; }
  pos.setArray(P);
}

// 4. decimate by vertex clustering: meshopt's simplifier gives up on a raw scan
// around 10% of its triangles, because the surface is thousands of disconnected
// shells with border edges everywhere
const prim0 = keep.listPrimitives()[0];
const pos0 = prim0.getAttribute("POSITION");
const nrm0 = prim0.getAttribute("NORMAL");
const uv0 = prim0.getAttribute("TEXCOORD_0");
const idx0 = prim0.getIndices();
const P = pos0.getArray(), N = nrm0 ? nrm0.getArray() : null, U = uv0 ? uv0.getArray() : null;
const I = idx0.getArray();
const before = I.length / 3;
const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k += 1) { mn[k] = Math.min(mn[k], P[i+k]); mx[k] = Math.max(mx[k], P[i+k]); }
const span = Math.max(mx[0]-mn[0], mx[1]-mn[1], mx[2]-mn[2]);
const cluster = (cell) => {
  const map = new Map();
  const cellOf = new Int32Array(P.length / 3);
  let n = 0;
  for (let v = 0; v < P.length / 3; v += 1) {
    const key = `${Math.floor((P[v*3]-mn[0])/cell)},${Math.floor((P[v*3+1]-mn[1])/cell)},${Math.floor((P[v*3+2]-mn[2])/cell)}`;
    let id = map.get(key);
    if (id === undefined) { id = n++; map.set(key, id); }
    cellOf[v] = id;
  }
  const acc = new Float64Array(n*3), accN = N ? new Float64Array(n*3) : null, accU = U ? new Float64Array(n*2) : null;
  const first = new Int32Array(n).fill(-1);
  const count = new Int32Array(n);
  for (let v = 0; v < P.length / 3; v += 1) {
    const id = cellOf[v]; count[id] += 1; if (first[id] < 0) first[id] = v;
    for (let k = 0; k < 3; k += 1) acc[id*3+k] += P[v*3+k];
    if (accN) for (let k = 0; k < 3; k += 1) accN[id*3+k] += N[v*3+k];
    if (accU) for (let k = 0; k < 2; k += 1) accU[id*2+k] += U[v*2+k];
  }
  const oP = new Float32Array(n*3), oN = accN ? new Float32Array(n*3) : null, oU = accU ? new Float32Array(n*2) : null;
  for (let id = 0; id < n; id += 1) {
    const c = count[id] || 1;
    for (let k = 0; k < 3; k += 1) oP[id*3+k] = acc[id*3+k]/c;
    if (oN) { const x = accN[id*3]/c, y = accN[id*3+1]/c, z = accN[id*3+2]/c; const l = Math.hypot(x,y,z)||1; oN[id*3]=x/l; oN[id*3+1]=y/l; oN[id*3+2]=z/l; }
    // UVs are not averaged: a cell can span a texture seam, and an average of
    // two distant texels lands on neither. The cell keeps a real vertex's UV.
    if (oU) { const f = first[id] >= 0 ? first[id] : 0; oU[id*2] = U[f*2]; oU[id*2+1] = U[f*2+1]; }
  }
  const oI = [];
  for (let i = 0; i < I.length; i += 3) {
    const a = cellOf[I[i]], b = cellOf[I[i+1]], c = cellOf[I[i+2]];
    if (a === b || b === c || a === c) continue;
    oI.push(a, b, c);
  }
  return { oP, oN, oU, oI };
};
let cell = span / 128;
let res = cluster(cell);
while (res.oI.length / 3 > budget && cell < span) { cell *= 1.2; res = cluster(cell); }
pos0.setArray(res.oP);
if (res.oN && nrm0) nrm0.setArray(res.oN);
if (res.oU && uv0) uv0.setArray(res.oU);
idx0.setArray(new Uint32Array(res.oI));

// 4b. bake the scan's albedo into vertex colours. A photogrammetry UV atlas is
// dozens of islands; decimating across them scrambles the mapping, so the colour
// is sampled per vertex before the mesh is reduced, and the texture is dropped.
{
  const material = root.listMaterials()[0];
  const tex = material.getBaseColorTexture();
  if (tex && uv0 && !process.env.SKIP_BAKE) {
    const raw = await sharp(Buffer.from(tex.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width: TW, height: TH, channels } = raw.info;
    const V = uv0.getArray();
    const colours = new Float32Array(V.length / 2 * 4);
    for (let v = 0; v < V.length / 2; v += 1) {
      const u = ((V[v*2] % 1) + 1) % 1, t = ((V[v*2+1] % 1) + 1) % 1;
      const x = Math.min(TW - 1, Math.floor(u * TW));
      const y = Math.min(TH - 1, Math.floor((1 - t) * TH));
      const o = (y * TW + x) * channels;
      colours[v*4] = raw.data[o] / 255;
      colours[v*4+1] = raw.data[o+1] / 255;
      colours[v*4+2] = raw.data[o+2] / 255;
      colours[v*4+3] = 1;
    }
    prim0.setAttribute("COLOR_0", doc.createAccessor().setType("VEC4").setArray(colours).setBuffer(root.listBuffers()[0]));
    material.setBaseColorTexture(null);
    material.setBaseColorFactor([1, 1, 1, 1]);
  }
}

// 5. cap and re-encode the textures, keeping the scan's own material
for (const texture of root.listTextures()) {
  const image = texture.getImage();
  if (!image) continue;
  const meta = await sharp(Buffer.from(image)).metadata();
  const longest = Math.max(meta.width ?? 0, meta.height ?? 0);
  const pipeline = longest > CAP
    ? sharp(Buffer.from(image)).resize(CAP, CAP, { fit: "inside", kernel: "lanczos3" })
    : sharp(Buffer.from(image));
  const jpeg = await pipeline.jpeg({ quality: 90 }).toBuffer();
  texture.setImage(new Uint8Array(jpeg)).setMimeType("image/jpeg");
}
await doc.transform(dedup(), prune());
await io.write(outPath, doc);

const after = res.oI.length / 3;
const b2 = getBounds(root.getDefaultScene() ?? root.listScenes()[0]);
console.log(`${outPath}: ${before} -> ${after} tris, ${(b2.max[0]-b2.min[0]).toFixed(3)} x ${(b2.max[1]-b2.min[1]).toFixed(3)} x ${(b2.max[2]-b2.min[2]).toFixed(3)} m, ${(await import("node:fs")).statSync(outPath).size} bytes, textures ${root.listTextures().length}`);
