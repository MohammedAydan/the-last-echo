// Turn the CC0 tied-sack scan into four sandbag variants.
//
//   node tools/assets/scripts/build-sack-variants.mjs <scan.glb> <outDir>
//
// The scan stands up (0.457 x 0.632 x 0.335 m, neck tied at the top). A sandbag
// lies on its side, so the scan is laid down first, then deformed per variant
// by moving the vertices - never by scaling the node, which would leave the
// folds reading as a scaled sack.
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [inPath, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

// Each variant is a deformation field over the laid-down sack.
// x runs along the sack (-L/2 tail side .. +L/2 tied neck), y up, z across.
const UV_SCALE = Number(process.env.UV_SCALE || 6);

const VARIANTS = {
  // settle: how far the sand settles; widen: sideways spread; neckSag: the
  // tied end droops; droop: the tail flattens; bulge: midriff swell;
  // roll: sand shifted to one side; dent: a pressed-in hollow; twist: how far
  // the cross-section rotates along the length; lift: the tail kicks up
  inflated: { squash: 0.58, widen: 1.02, neckSag: 0.012, droop: 0.006, bulge: 0.045, roll: 0.03, dent: 0.0, twist: 0.05, lift: 0.0 },
  compressed: { squash: 0.36, widen: 1.22, neckSag: 0.002, droop: 0.002, bulge: 0.008, roll: -0.02, dent: 0.0, twist: -0.04, lift: 0.0 },
  slumped: { squash: 0.50, widen: 1.06, neckSag: 0.040, droop: 0.030, bulge: 0.018, roll: 0.085, dent: 0.030, twist: 0.22, lift: 0.0 },
  flat: { squash: 0.30, widen: 1.26, neckSag: 0.000, droop: 0.000, bulge: 0.004, roll: 0.0, dent: 0.014, twist: -0.16, lift: 0.030 },
};

const doc = await io.read(inPath);
const root = doc.getRoot();
const mesh = root.listMeshes()[0];
const prim = mesh.listPrimitives()[0];
const pos = prim.getAttribute("POSITION");
const nor = prim.getAttribute("NORMAL");
const src = pos.getArray();
const n = pos.getCount();

// lay the sack down: rotate -90 deg about z, so +y becomes +x
const laid = new Float32Array(src.length);
for (let i = 0; i < n; i += 1) {
  const x = src[i * 3], y = src[i * 3 + 1], z = src[i * 3 + 2];
  laid[i * 3] = y;        // standing height becomes length
  laid[i * 3 + 1] = -x;   // the side becomes the top
  laid[i * 3 + 2] = z;
}
// the scan arrives in its own units; put it in metres at sandbag length
const TARGET_LENGTH = 0.55;
let rawMin = Infinity, rawMax = -Infinity;
for (let i = 0; i < n; i += 1) { rawMin = Math.min(rawMin, laid[i * 3]); rawMax = Math.max(rawMax, laid[i * 3]); }
const s = TARGET_LENGTH / (rawMax - rawMin);
for (let i = 0; i < laid.length; i += 1) laid[i] *= s;
let minX = Infinity, maxX = -Infinity, minY = Infinity, minZ = Infinity, maxZ = -Infinity;
for (let i = 0; i < n; i += 1) {
  minX = Math.min(minX, laid[i * 3]); maxX = Math.max(maxX, laid[i * 3]);
  minY = Math.min(minY, laid[i * 3 + 1]);
  minZ = Math.min(minZ, laid[i * 3 + 2]); maxZ = Math.max(maxZ, laid[i * 3 + 2]);
}
const L = maxX - minX, H = maxX, halfZ = (maxZ - minZ) / 2;
const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
console.log(`laid down: ${L.toFixed(3)} long, ${(maxZ - minZ).toFixed(3)} wide, top at ${(-minY).toFixed(3)}`);

for (const [name, v] of Object.entries(VARIANTS)) {
  const d = await io.read(inPath);
  const r = d.getRoot();
  const p = r.listMeshes()[0].listPrimitives()[0];
  const a = p.getAttribute("POSITION");
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    let x = laid[i * 3] - cx;
    let y = laid[i * 3 + 1];
    let z = laid[i * 3 + 2] - cz;
    const u = (x + L / 2) / L;          // 0 at the tail, 1 at the tied neck
    // squash: the sand settles, so the top comes down more than the bottom
    const settle = 1 - (1 - v.squash) * smooth((y + 0.02) / (H * 0.9));
    y *= settle;
    // a full bag bulges out at the middle and pinches at the ends
    const mid = Math.sin(Math.PI * Math.min(1, Math.max(0, u)));
    z *= v.widen * (0.94 + 0.12 * mid);
    // the neck end sags under its own weight and the tail flattens out
    y -= v.neckSag * smooth((u - 0.55) / 0.45) * (1 - Math.abs(z) / halfZ);
    y -= v.droop * smooth((0.35 - u) / 0.35) * 0.6;
    // the spare cloth past the tie is a tight stub, not an open frill: pull
    // the mouth in so it reads as a folded neck instead of a burst sack
    const tighten = 1 - 0.62 * smooth((u - 0.74) / 0.26);
    y *= tighten;
    z *= tighten;
    // a twist along the length: the cross-section rotates, so the folds spiral
    const ang = v.twist * (u - 0.5) * 2;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const ty = y * ca - z * sa, tz = y * sa + z * ca;
    y = ty; z = tz;
    // a pressed-in hollow, as if something heavy rested on it
    if (v.dent > 0) {
      const du = (u - 0.42) / 0.20, dz = (z + halfZ * 0.45) / (halfZ * 0.55);
      const fall = Math.max(0, 1 - du * du) * Math.max(0, 1 - dz * dz);
      y -= v.dent * fall;
      z += Math.sign(z || 1) * v.dent * 0.5 * fall;
    }
    // the tail kicks up when the bag is not full at that end
    y += v.lift * smooth((0.30 - u) / 0.30);
    // sand shifts to one side: the whole bag rolls a little
    z += v.roll * mid;
    // the middle pushes out sideways, the way a filled sack does
    z += Math.sign(z || 1) * v.bulge * mid * Math.abs(z) / halfZ;
    out[i * 3] = x;
    out[i * 3 + 1] = y;
    out[i * 3 + 2] = z;
  }
  // sit it on the ground
  let lo = Infinity;
  for (let i = 0; i < n; i += 1) lo = Math.min(lo, out[i * 3 + 1]);
  for (let i = 0; i < n; i += 1) out[i * 3 + 1] -= lo;
  a.setArray(out);
  // the scan's UVs span 0..1 over the whole sack, which stretches one hessian
  // tile across 0.55 m; tile it so the weave lands at a real thread size
  const uv = p.getAttribute("TEXCOORD_0");
  const uva = uv.getArray();
  for (let i = 0; i < uva.length; i += 1) uva[i] *= UV_SCALE;
  uv.setArray(uva);
  // normals from the deformed triangles
  const idx = p.getIndices().getArray();
  const acc = new Float32Array(n * 3);
  for (let i = 0; i < idx.length; i += 3) {
    const i0 = idx[i] * 3, i1 = idx[i + 1] * 3, i2 = idx[i + 2] * 3;
    const ux = out[i1] - out[i0], uy = out[i1 + 1] - out[i0 + 1], uz = out[i1 + 2] - out[i0 + 2];
    const vx = out[i2] - out[i0], vy = out[i2 + 1] - out[i0 + 1], vz = out[i2 + 2] - out[i0 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [i0, i1, i2]) { acc[k] += nx; acc[k + 1] += ny; acc[k + 2] += nz; }
  }
  for (let i = 0; i < n; i += 1) {
    const len = Math.hypot(acc[i * 3], acc[i * 3 + 1], acc[i * 3 + 2]) || 1;
    acc[i * 3] /= len; acc[i * 3 + 1] /= len; acc[i * 3 + 2] /= len;
  }
  p.getAttribute("NORMAL").setArray(acc);
  r.listNodes().forEach((nd) => nd.setScale([1, 1, 1]).setTranslation([0, 0, 0]));
  const file = join(outDir, `sandbag_scan_${name}.glb`);
  await io.write(file, d);
  const tris = p.getIndices().getCount() / 3;
  console.log(`wrote ${file}: ${tris} tris, ${name}`);
}
