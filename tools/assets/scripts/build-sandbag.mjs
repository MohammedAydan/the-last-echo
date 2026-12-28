// A filled sandbag is a flattened cushion, not a lens.
//
// The lead's correction: flat top and flat bottom, corner radius of a couple of
// centimetres rather than a rounded blob, a slight bulge where the sand pushes
// the cloth out at the sides, and a gathered tie at the closure end. The seam is
// geometry - a thin raised band of darker thread around the top face - so it
// reads from any angle instead of being painted on.
//
//   node tools/assets/scripts/build-sandbag.mjs <material.glb> <out.glb> [L] [H] [W] [seg] [rings] [shape]
//
// shape: intact | compressed | slumped
import { NodeIO } from "@gltf-transform/core";

const [matPath, outPath, L = "0.55", H = "0.15", W = "0.30", seg = "24", rings = "12", shape = "intact"] = process.argv.slice(2);
const LEN = +L, HEI = +H, WID = +W;
const M = +seg; // points around the cross-section
const K = +rings; // stations along the length
const TILE = 0.25; // metres per texture repeat, matches make-hessian.mjs

const a = LEN / 2; // half length (x)
const b = HEI / 2; // half height (y)
const c = WID / 2; // half width (z)
const R = Math.min(0.025, b * 0.6, c * 0.4); // corner radius: 2.5 cm on a 55 cm bag
const CAP = Math.min(0.05, LEN * 0.12); // how far the ends round over
const TIE = Math.min(0.075, LEN * 0.16); // gathered closure at +x

const doc = await new NodeIO().read(matPath);
for (const mesh of doc.getRoot().listMeshes()) mesh.dispose();
for (const node of doc.getRoot().listNodes()) node.dispose();
for (const scene of doc.getRoot().listScenes()) scene.dispose();
const mats = doc.getRoot().listMaterials();
const cloth = mats[0];
const seamMat = mats[1] ?? mats[0];

// ---- cross-section: a rounded rectangle, sampled at equal arc length -------
function roundedRect(cw, ch, r) {
  const pts = [];
  const arc = (cz, cy, from, to) => {
    const n = 16;
    for (let i = 0; i <= n; i += 1) {
      const t = from + ((to - from) * i) / n;
      pts.push([cz + Math.cos(t) * r, cy + Math.sin(t) * r]);
    }
  };
  pts.push([cw, -(ch - r)]);
  pts.push([cw, ch - r]);
  arc(cw - r, ch - r, 0, Math.PI / 2);
  arc(-(cw - r), ch - r, Math.PI / 2, Math.PI);
  arc(-(cw - r), -(ch - r), Math.PI, Math.PI * 1.5);
  arc(cw - r, -(ch - r), Math.PI * 1.5, Math.PI * 2);
  // resample to M points, equal spacing, plus the cumulative length for UVs
  const lens = [0];
  for (let i = 1; i <= pts.length; i += 1) {
    const p = pts[i - 1], q = pts[i % pts.length];
    lens.push(lens[i - 1] + Math.hypot(q[0] - p[0], q[1] - p[1]));
  }
  const total = lens[lens.length - 1];
  const out = [];
  let j = 0;
  for (let i = 0; i < M; i += 1) {
    const target = (total * i) / M;
    while (lens[j + 1] < target) j += 1;
    const p = pts[j], q = pts[(j + 1) % pts.length];
    const t = (target - lens[j]) / (lens[j + 1] - lens[j] || 1);
    out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, target]);
  }
  return { pts: out, total };
}
const section = roundedRect(c, b, R);

// ---- profile along the length ---------------------------------------------
const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
function station(i) {
  const t = i / K;
  const x = -a + 2 * a * t;
  const fromEnd = Math.min(x + a, a - x);
  // rounded-over ends: the cross-section shrinks as it approaches the tip
  const endT = fromEnd >= CAP ? 1 : 0.72 + 0.28 * Math.sqrt(Math.max(0, 1 - Math.pow((CAP - fromEnd) / CAP, 2)));
  // sand pushes the cloth out at the middle of the bag
  const bulgeZ = 1 + 0.055 * Math.sin(Math.PI * t);
  const bulgeY = 1 + 0.03 * Math.sin(Math.PI * t);
  // the closure end is gathered and tied
  const tie = smooth((x - (a - TIE)) / TIE);
  let sz = endT * bulgeZ * (1 - 0.58 * tie);
  let sy = endT * bulgeY * (1 - 0.16 * tie);
  let lift = 0;
  if (shape === "compressed") {
    sy *= 0.60; // squashed under the bags above it
    sz *= 1.09;
    lift = 0.012 * Math.sin(Math.PI * t); // shoulder where it is squeezed out
  } else if (shape === "slumped") {
    sy *= 0.82;
    sz *= 1.04;
    lift = -0.045 * Math.pow(Math.max(0, t - 0.35) / 0.65, 2); // one end sags
  }
  return { x, sz, sy, tie, lift };
}

const positions = [], normals = [], uvs = [], indices = [];
const ring = [];
for (let i = 0; i <= K; i += 1) {
  const st = station(i);
  for (let j = 0; j < M; j += 1) {
    const [pz, py, s] = section.pts[j];
    const theta = (j / M) * Math.PI * 2;
    // gathers at the tie: the cloth puckers around the neck
    const gather = 1 + 0.09 * Math.sin(5 * theta) * st.tie;
    const z = pz * st.sz * gather;
    const y = py * st.sy * gather + st.lift;
    positions.push(st.x, y, z);
    uvs.push(s / TILE, (st.x + a) / TILE);
  }
  ring.push(i * M);
}
for (let i = 0; i < K; i += 1) {
  for (let j = 0; j < M; j += 1) {
    const a0 = i * M + j, b0 = i * M + ((j + 1) % M);
    const c0 = (i + 1) * M + j, d0 = (i + 1) * M + ((j + 1) % M);
    indices.push(a0, c0, b0, b0, c0, d0);
  }
}
// flat caps at both ends (the sewn end and the tied neck)
for (const [i, flip] of [[0, true], [K, false]]) {
  const centre = positions.length / 3;
  const st = station(i);
  positions.push(st.x, st.lift, 0);
  uvs.push(0.5, 0.5);
  for (let j = 0; j < M; j += 1) {
    const p = i * M + j, q = i * M + ((j + 1) % M);
    if (flip) indices.push(centre, q, p); else indices.push(centre, p, q);
  }
}

// ---- seam: a raised band of darker thread around the top face --------------
const seamStart = -a + CAP * 0.9;
const seamEnd = a - TIE * 1.05;
const zTop = (c - R) * 0.98; // inside the top face's rounded edge
const seamPts = [];
const NS = 10;
for (let i = 0; i <= NS; i += 1) {
  const x = seamStart + ((seamEnd - seamStart) * i) / NS;
  seamPts.push([x, zTop]);
}
for (let i = 0; i <= NS; i += 1) {
  const x = seamEnd - ((seamEnd - seamStart) * i) / NS;
  seamPts.push([x, -zTop]);
}
const seamBase = positions.length / 3;
const topY = (x) => {
  // top surface height at this station, following the same profile
  const t = (x + a) / (2 * a);
  const st = station(Math.round(t * K));
  return b * st.sy + st.lift;
};
for (let i = 0; i < seamPts.length; i += 1) {
  const [x, z] = seamPts[i];
  const y = topY(x);
  const inner = 0.006; // band width
  positions.push(x, y + 0.0035, z);
  positions.push(x, y + 0.0035, z > 0 ? z - inner : z + inner);
  uvs.push(0, (x + a) / TILE, 0.2, (x + a) / TILE);
}
for (let i = 0; i < seamPts.length; i += 1) {
  const n = (i + 1) % seamPts.length;
  const a0 = seamBase + i * 2, b0 = a0 + 1, c0 = seamBase + n * 2, d0 = c0 + 1;
  indices.push(a0, c0, b0, b0, c0, d0);
}

// ---- normals by face accumulation -----------------------------------------
normals.length = positions.length;
// Holes read as undefined, and undefined + a face normal is NaN: fill first.
for (let i = 0; i < normals.length; i += 1) normals[i] = 0;
const P = positions;
for (let i = 0; i < indices.length; i += 3) {
  const i0 = indices[i] * 3, i1 = indices[i + 1] * 3, i2 = indices[i + 2] * 3;
  const ux = P[i1] - P[i0], uy = P[i1 + 1] - P[i0 + 1], uz = P[i1 + 2] - P[i0 + 2];
  const vx = P[i2] - P[i0], vy = P[i2 + 1] - P[i0 + 1], vz = P[i2 + 2] - P[i0 + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  for (const idx of [i0, i1, i2]) {
    normals[idx] += nx; normals[idx + 1] += ny; normals[idx + 2] += nz;
  }
}
for (let i = 0; i < normals.length; i += 3) {
  const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
  normals[i] /= len; normals[i + 1] /= len; normals[i + 2] /= len;
}

// ---- write -----------------------------------------------------------------
const buf = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
const bodyCount = seamBase * 0 + (seamBase); // body vertices end where the seam starts
const mk = (start, count, idxFrom, idxTo, material) => doc.createPrimitive()
  .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array(positions.slice(start * 3, (start + count) * 3))).setBuffer(buf))
  .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(new Float32Array(normals.slice(start * 3, (start + count) * 3))).setBuffer(buf))
  .setAttribute("TEXCOORD_0", doc.createAccessor().setType("VEC2").setArray(new Float32Array(uvs.slice(start * 2, (start + count) * 2))).setBuffer(buf))
  .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices.slice(idxFrom, idxTo).map((v) => v - start))).setBuffer(buf))
  .setMaterial(material);
const bodyIdxCount = (K * M * 6) + (M * 3 * 2);
const mesh = doc.createMesh("sandbag_" + shape)
  .addPrimitive(mk(0, bodyCount, 0, bodyIdxCount, cloth))
  .addPrimitive(mk(bodyCount, positions.length / 3 - bodyCount, bodyIdxCount, indices.length, seamMat));
doc.createScene("scene").addChild(doc.createNode("sandbag_" + shape).setMesh(mesh));
await new NodeIO().write(outPath, doc);
console.log(`wrote ${outPath}: ${indices.length / 3} triangles (body ${bodyIdxCount / 3}, seam ${(indices.length - bodyIdxCount) / 3}), ${LEN}x${HEI}x${WID} m, ${shape}`);
