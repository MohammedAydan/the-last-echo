// A filled sandbag, built to the measurements, wearing a real woven hessian.
//
// Topology is a subdivided cube projected onto a sphere: a regular quad grid
// with no poles, so the crown is a plateau rather than a pinched star, and the
// mesh is welded shut, so there is no slit where the side meets the top.
// The shape is then deformed to what a bag does under a wall: flat base, a
// waist that swells in the middle, tucked shoulders, one end squashed lower.
//
//   node tools/assets/scripts/build-sandbag-form.mjs <weave.glb|jpg> <out.glb> [len] [wid] [hgt] [bulge] [seed]
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { prune } from "@gltf-transform/functions";
import sharp from "sharp";

const [weavePath, outPath, lenArg, widArg, hgtArg, bulgeArg, seedArg] = process.argv.slice(2);
const LEN = Number(lenArg ?? 0.5), WID = Number(widArg ?? 0.3), HGT = Number(hgtArg ?? 0.15);
const BULGE = Number(bulgeArg ?? 0.05), SEED = Number(seedArg ?? 1);
const TILE = Number(process.env.TILE ?? 0.06);   // metres of bag covered by one weave tile
const SEAM = Number(process.env.SEAM ?? 0);       // depth of the stitched seam groove, metres
const NORMAL_BOOST = Number(process.env.NORMAL_BOOST ?? 3.0);
const ALB_CONTRAST = Number(process.env.ALB_CONTRAST ?? 1.14);       // depth of the stitched seam groove, metres
const N = 9;                                     // grid per cube face -> 972 tris

const rnd = (i) => { const x = Math.sin(i * 12.9898 + SEED * 78.233) * 43758.5453; return x - Math.floor(x); };
// per-seed shape knobs: no two bags in a wall are the same bag
const E = 0.44 + 0.08 * rnd(101);                 // corner softness (1 = sphere, lower = boxier)
const PUFF = BULGE * (0.75 + 0.6 * rnd(404));     // how hard the middle swells
const LEAN = (rnd(202) - 0.5) * 0.45;             // one end squashed lower
const TWIST = (rnd(303) - 0.5) * 0.22;            // one end pushed sideways

const faces = [
  (u, v) => [1, v, u], (u, v) => [-1, v, u],
  (u, v) => [u, 1, v], (u, v) => [u, -1, v],
  (u, v) => [u, v, 1], (u, v) => [u, v, -1],
];

const deform = (c) => {
  const l = Math.hypot(c[0], c[1], c[2]) || 1;
  const q = [c[0] / l, c[1] / l, c[2] / l].map((a) => Math.sign(a) * Math.pow(Math.abs(a), E));
  // vertical: tanh gives a plateau crown and a flat base, the way a bag settles
  const yt = Math.tanh(q[1] * 3.0) / Math.tanh(3.0);
  let y = HGT * 0.5 * (yt + 1);
  // horizontal: widest at mid height, tucked at the shoulders, spreading at the base
  const h = 2 * y / HGT - 1;                      // -1 base .. +1 crown
  const swell = 1 + PUFF * (1 - h * h) + PUFF * 0.3 * (1 - h);
  let x = q[0] * LEN * 0.5 * swell;
  let z = q[2] * WID * 0.5 * swell;
  // a bag in a wall is never level and never straight
  y += LEAN * 0.5 * HGT * (x / (LEN * 0.5));
  x += TWIST * 0.5 * LEN * (z / (WID * 0.5)) * (0.35 + 0.65 * (y / HGT));
  // the stitched seam: sandbags are sewn shut along one long side, and the seam
  // sits as a shallow groove on that edge once the bag is filled
  if (SEAM > 0) {
    const yc = HGT * 0.52, sg = HGT * 0.13;
    const band = Math.exp(-((y - yc) * (y - yc)) / (2 * sg * sg));
    const side = Math.min(1, Math.max(0, (Math.abs(z) / (WID * 0.5) - 0.45) / 0.35));
    const groove = SEAM * band * side;
    z -= Math.sign(z) * groove;
    y += groove * 0.35;
  }
  // the crown is soft, not a machined plane
  y += 0.004 * Math.sin(x * 19 + SEED * 3.1) * Math.cos(z * 27 + SEED * 1.7) * Math.max(0, h);
  if (y < 0.002) y = 0.002;
  return [x, y, z];
};

const pos = [], idx = [], thv = [];
const map = new Map();
const vid = (c) => {
  const k = c.map((a) => Math.round(a * 1e4)).join(",");
  const hit = map.get(k);
  if (hit !== undefined) return hit;
  const p = deform(c);
  const i = pos.length / 3;
  pos.push(p[0], p[1], p[2]);
  thv.push(Math.atan2(c[2], c[1]));
  map.set(k, i);
  return i;
};
for (const f of faces) {
  const g = [];
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) g.push(vid(f(-1 + 2 * i / N, -1 + 2 * j / N)));
  const at = (j, i) => g[j * (N + 1) + i];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = at(j, i), b = at(j, i + 1), c = at(j + 1, i), d = at(j + 1, i + 1);
    // outward winding, checked against the direction from the bag's centre
    const tri = [a, b, c, b, d, c];
    const P0 = pos.slice(a * 3, a * 3 + 3), P1 = pos.slice(b * 3, b * 3 + 3), P2 = pos.slice(c * 3, c * 3 + 3);
    const ux = P1[0] - P0[0], uy = P1[1] - P0[1], uz = P1[2] - P0[2];
    const vx = P2[0] - P0[0], vy = P2[1] - P0[1], vz = P2[2] - P0[2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const mid = [(P0[0] + P1[0] + P2[0]) / 3, (P0[1] + P1[1] + P2[1]) / 3 - HGT / 2, (P0[2] + P1[2] + P2[2]) / 3];
    if (n[0] * mid[0] + n[1] * mid[1] + n[2] * mid[2] < 0) idx.push(a, c, b, b, c, d);
    else idx.push(...tri);
  }
}

// settle the bag to exactly the measured size, centred and sitting on y = 0:
// the swell and the lean push a few centimetres past the target otherwise, and
// a wall laid out on the nominal size would leave gaps
const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], pos[i + k]); mx[k] = Math.max(mx[k], pos[i + k]); }
const fit = [LEN / (mx[0] - mn[0]), HGT / (mx[1] - mn[1]), WID / (mx[2] - mn[2])];
for (let i = 0; i < pos.length; i += 3) {
  pos[i] = (pos[i] - (mn[0] + mx[0]) / 2) * fit[0];
  pos[i + 1] = (pos[i + 1] - mn[1]) * fit[1];
  pos[i + 2] = (pos[i + 2] - (mn[2] + mx[2]) / 2) * fit[2];
}

const doc = new Document();
const buffer = doc.createBuffer();
const P = new Float32Array(pos);
const Nm = new Float32Array(pos.length);
for (let t = 0; t < idx.length; t += 3) {
  const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
  const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
  const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  for (const o of [a, b, c]) { Nm[o] += nx; Nm[o + 1] += ny; Nm[o + 2] += nz; }
}
for (let i = 0; i < Nm.length; i += 3) {
  const l = Math.hypot(Nm[i], Nm[i + 1], Nm[i + 2]) || 1;
  Nm[i] /= l; Nm[i + 1] /= l; Nm[i + 2] /= l;
}
// The cloth wraps round the bag's girth, so the UV does too: u follows the arc
// length of the cross-section outline and v runs along the length. A box
// projection switches axes across the rounded edges and shears the weave there;
// this keeps one continuous, even weave, with its only seam on the underside.
const NS = 360, TH0 = -Math.PI / 2;
const thArr = new Float64Array(NS + 1), sArr = new Float64Array(NS + 1);
let acc = 0, prev = null;
for (let k = 0; k <= NS; k++) {
  const th = TH0 + 2 * Math.PI * k / NS;
  const q = deform([0, Math.cos(th), Math.sin(th)]);
  const pt = [(q[0] - (mn[0] + mx[0]) / 2) * fit[0], (q[1] - mn[1]) * fit[1], (q[2] - (mn[2] + mx[2]) / 2) * fit[2]];
  if (prev) acc += Math.hypot(pt[1] - prev[1], pt[2] - prev[2]);
  thArr[k] = th; sArr[k] = acc; prev = pt;
}
const girth = acc;
const uv = new Float32Array(pos.length / 3 * 2);
for (let i = 0, k = 0; i < pos.length; i += 3, k += 2) {
  let t = (thv[i / 3] - TH0) % (Math.PI * 2);
  if (t < 0) t += Math.PI * 2;
  const f = t / (Math.PI * 2) * NS;
  const i0 = Math.min(NS - 1, Math.floor(f)), w = f - i0;
  const su = sArr[i0] + (sArr[i0 + 1] - sArr[i0]) * w;
  uv[k] = su / TILE;
  uv[k + 1] = pos[i] / TILE;
}

// scale the tangent-space normal away from flat and renormalise
const boost = async ({ data, info }, k) => {
  const w = info.width, h = info.height, out = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    let nx = (data[i * 3] / 255 * 2 - 1) * k, ny = (data[i * 3 + 1] / 255 * 2 - 1) * k, nz = data[i * 3 + 2] / 255 * 2 - 1;
    const l = Math.hypot(nx, ny, nz) || 1;
    out[i * 3] = Math.round((nx / l * 0.5 + 0.5) * 255);
    out[i * 3 + 1] = Math.round((ny / l * 0.5 + 0.5) * 255);
    out[i * 3 + 2] = Math.round((nz / l * 0.5 + 0.5) * 255);
  }
  return sharp(out, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
};

// the weave: a library material set carries a real normal map, which is what
// woven cloth needs and what a photo of crumpled cloth cannot supply
let albedo, normal, rough = null;
if (weavePath.endsWith(".glb")) {
  const matDoc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(weavePath);
  const donor = matDoc.getRoot().listMaterials()[0];
  const enc = async (tex, size) => sharp(Buffer.from(tex.getImage())).resize(size, size, { fit: "fill" }).jpeg({ quality: 92 }).toBuffer();
  // a touch of contrast: the source albedo is soft, and at two metres the weave
  // is sub-pixel, so what carries the burlap read is the mottle in the colour
  albedo = await sharp(Buffer.from(donor.getBaseColorTexture().getImage())).resize(1024, 1024, { fit: "fill" })
    .linear(ALB_CONTRAST, -(ALB_CONTRAST - 1) * 128).jpeg({ quality: 92 }).toBuffer();
  // the weave has to read on a 50 cm bag, so the threads are pushed well past
  // the strength of the source map (a 1:1 copy of it reads as smooth leather)
  normal = donor.getNormalTexture() ? await boost(await sharp(Buffer.from(donor.getNormalTexture().getImage())).resize(1024, 1024, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true }), NORMAL_BOOST) : null;
  rough = donor.getMetallicRoughnessTexture() ? await enc(donor.getMetallicRoughnessTexture(), 512) : null;
} else {
  albedo = await sharp(weavePath).resize(1024, 1024, { fit: "fill" }).jpeg({ quality: 92 }).toBuffer();
}
if (!normal) {
  const { data, info } = await sharp(albedo).greyscale().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height;
  const nbuf = Buffer.alloc(w * h * 3);
  const at = (x, y) => data[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) / 255;
    const dy = (at(x, y + 1) - at(x, y - 1)) / 255;
    const n = [-dx * 3.0, -dy * 3.0, 1];
    const l = Math.hypot(n[0], n[1], n[2]);
    const o = (y * w + x) * 3;
    nbuf[o] = Math.round((n[0] / l * 0.5 + 0.5) * 255);
    nbuf[o + 1] = Math.round((n[1] / l * 0.5 + 0.5) * 255);
    nbuf[o + 2] = Math.round((n[2] / l * 0.5 + 0.5) * 255);
  }
  normal = await sharp(nbuf, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
}

const tex = (n, b) => doc.createTexture(n).setImage(new Uint8Array(b)).setMimeType("image/jpeg");
const mat = doc.createMaterial("mat.fabric.sandbag_01")
  .setBaseColorTexture(tex("weave", albedo))
  .setNormalTexture(tex("weave_normal", normal))
  .setRoughnessFactor(1).setMetallicFactor(0);
if (rough) mat.setMetallicRoughnessTexture(tex("weave_orm", rough));
const prim = doc.createPrimitive().setMaterial(mat)
  .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(P).setBuffer(buffer))
  .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(Nm).setBuffer(buffer))
  .setAttribute("TEXCOORD_0", doc.createAccessor().setType("VEC2").setArray(uv).setBuffer(buffer))
  .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(idx)).setBuffer(buffer));
doc.createMesh("sandbag").addPrimitive(prim);
doc.createScene("scene").addChild(doc.createNode("sandbag").setMesh(doc.getRoot().listMeshes()[0]));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
await doc.transform(prune());
await io.write(outPath, doc);
console.log(outPath, Math.round(idx.length / 3), "tris", LEN + "x" + HGT + "x" + WID, "verts", pos.length / 3);
