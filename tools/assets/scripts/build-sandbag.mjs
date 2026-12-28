// A filled sandbag is a flattened cushion, not a lens.
//
// Flat top and bottom, a 2.5 cm corner radius, a bulge where the sand pushes the
// cloth out at the sides, creases and low undulation from being dropped and
// stacked, a 1.5 cm seam with stitch dashes, and a gathered end that droops and
// is tied with a cord.
//
//   node tools/assets/scripts/build-sandbag.mjs <material.glb> <out.glb> [L] [H] [W] [seg] [rings] [shape]
//
// shape: intact | compressed | slumped
import { NodeIO } from "@gltf-transform/core";

const [matPath, outPath, L = "0.55", H = "0.15", W = "0.30", seg = "22", rings = "13", shape = "intact"] = process.argv.slice(2);
const LEN = +L, HEI = +H, WID = +W;
const M = +seg; // points around the cross-section
const K = +rings; // stations along the length
const TILE = 0.35; // metres per texture repeat, matches make-hessian.mjs

const a = LEN / 2, b = HEI / 2, c = WID / 2;
const R = Math.min(0.025, b * 0.6, c * 0.4); // corner radius
const CAP = Math.min(0.05, LEN * 0.12); // how far the ends round over
const TIE = Math.min(0.075, LEN * 0.16); // gathered closure at +x

const doc = await new NodeIO().read(matPath);
for (const mesh of doc.getRoot().listMeshes()) mesh.dispose();
for (const node of doc.getRoot().listNodes()) node.dispose();
for (const scene of doc.getRoot().listScenes()) scene.dispose();
const mats = doc.getRoot().listMaterials();
const cloth = mats[0];
const dark = mats[1] ?? mats[0];

const groups = {
  cloth: { pos: [], uv: [], idx: [] },
  dark: { pos: [], uv: [], idx: [] },
};

// ---- cross-section: a rounded rectangle, sampled at equal arc length -------
function roundedRect(cw, ch, r) {
  const pts = [];
  const arc = (cz, cy, from, to) => {
    const n = 12;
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

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
function station(i) {
  const t = i / K;
  const x = -a + 2 * a * t;
  const fromEnd = Math.min(x + a, a - x);
  const endT = fromEnd >= CAP ? 1 : 0.72 + 0.28 * Math.sqrt(Math.max(0, 1 - Math.pow((CAP - fromEnd) / CAP, 2)));
  const bulgeZ = 1 + 0.055 * Math.sin(Math.PI * t);
  const bulgeY = 1 + 0.03 * Math.sin(Math.PI * t);
  const tie = smooth((x - (a - TIE)) / TIE);
  let sz = endT * bulgeZ * (1 - 0.58 * tie);
  let sy = endT * bulgeY * (1 - 0.16 * tie);
  let lift = 0;
  if (shape === "compressed") {
    sy *= 0.60;
    sz *= 1.09;
    lift = 0.012 * Math.sin(Math.PI * t);
  } else if (shape === "slumped") {
    sy *= 0.82;
    sz *= 1.04;
    lift = -0.045 * Math.pow(Math.max(0, t - 0.35) / 0.65, 2);
  }
  // the gathered end folds over and droops instead of ending in a cut face
  const droopStart = a - TIE * 1.8;
  if (x > droopStart) {
    const g = (x - droopStart) / (a - droopStart);
    lift -= 0.055 * g * g;
  }
  return { x, sz, sy, tie, lift, t };
}

// low-frequency undulation where the sand settles, plus creases at the corners
function undulate(x, z, py, sy) {
  const face = smooth((Math.abs(py / (b * 1.0)) - 0.55) / 0.45);
  const w = 0.0026 * Math.sin((x / 0.19) * Math.PI * 2 + 1.1) * Math.cos((z / 0.13) * Math.PI * 2)
    + 0.0016 * Math.sin((x / 0.07) * Math.PI * 2 + 2.4);
  return w * face * (sy > 0 ? 1 : 0);
}

const st = [];
for (let i = 0; i <= K; i += 1) st.push(station(i));

for (let i = 0; i <= K; i += 1) {
  const s = st[i];
  for (let j = 0; j < M; j += 1) {
    const [pz, py, arc] = section.pts[j];
    const theta = (j / M) * Math.PI * 2;
    const gather = 1 + 0.09 * Math.sin(5 * theta) * s.tie;
    // creases: the cloth pulls in along the four corner arcs
    const corner = Math.pow(Math.abs(pz / c), 4) * Math.pow(Math.abs(py / b), 4);
    const crease = 1 - 0.05 * corner;
    const z = pz * s.sz * gather * crease;
    const y = py * s.sy * gather * crease + s.lift + undulate(s.x, z, py, s.sy);
    groups.cloth.pos.push(s.x, y, z);
    groups.cloth.uv.push(arc / TILE, (s.x + a) / TILE);
  }
}
for (let i = 0; i < K; i += 1) {
  for (let j = 0; j < M; j += 1) {
    const a0 = i * M + j, b0 = i * M + ((j + 1) % M);
    const c0 = (i + 1) * M + j, d0 = (i + 1) * M + ((j + 1) % M);
    groups.cloth.idx.push(a0, c0, b0, b0, c0, d0);
  }
}
for (const [i, flip] of [[0, true], [K, false]]) {
  const s = st[i];
  const centre = groups.cloth.pos.length / 3;
  groups.cloth.pos.push(s.x, s.lift, 0);
  groups.cloth.uv.push(0.5, 0.5);
  for (let j = 0; j < M; j += 1) {
    const p = i * M + j, q = i * M + ((j + 1) % M);
    if (flip) groups.cloth.idx.push(centre, q, p); else groups.cloth.idx.push(centre, p, q);
  }
}

// ---- seam: a 1.5 cm band around the top face, with stitch dashes -----------
const seamStart = -a + CAP * 0.9;
const seamEnd = a - TIE * 1.25;
const zTop = (c - R) * 0.97;
const topY = (x) => {
  const t = (x + a) / (2 * a);
  const s = station(Math.round(t * K));
  return b * s.sy + s.lift;
};
const NS = 10;
const loop = [];
for (let i = 0; i <= NS; i += 1) loop.push([seamStart + ((seamEnd - seamStart) * i) / NS, zTop]);
for (let i = 0; i <= NS; i += 1) loop.push([seamEnd - ((seamEnd - seamStart) * i) / NS, -zTop]);
const bandBase = groups.cloth.pos.length / 3;
const HALF = 0.0075; // 1.5 cm wide
for (const [x, z] of loop) {
  const y = topY(x);
  const inward = z > 0 ? -1 : 1;
  groups.cloth.pos.push(x, y + 0.0040, z);
  groups.cloth.pos.push(x, y + 0.0040, z + inward * HALF * 2);
  groups.cloth.uv.push(0, (x + a) / TILE, 0.06, (x + a) / TILE);
}
for (let i = 0; i < loop.length; i += 1) {
  const n = (i + 1) % loop.length;
  const a0 = bandBase + i * 2, b0 = a0 + 1, c0 = bandBase + n * 2, d0 = c0 + 1;
  groups.cloth.idx.push(a0, c0, b0, b0, c0, d0);
}
// stitch dashes: short dark bars every ~5 mm along both sides of the band
for (const side of [0, 1]) {
  for (let x = seamStart + 0.006; x < seamEnd - 0.006; x += 0.019) {
    const z = (side === 0 ? zTop : -zTop) - (side === 0 ? HALF * 0.9 : -HALF * 0.9);
    const y = topY(x) + 0.0042;
    const base = groups.dark.pos.length / 3;
    const w = 0.006, h = 0.0035;
    for (const [dx, dz] of [[-w, -h], [w, -h], [w, h], [-w, h]]) {
      groups.dark.pos.push(x + dx, y, z + dz);
      groups.dark.uv.push(0.5, 0.5);
    }
    groups.dark.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
}

// ---- cord around the gathered neck ----------------------------------------
{
  const s = st[Math.round(K * (1 - TIE * 0.45 / (2 * a)))];
  const rz = Math.abs(c * s.sz) + 0.004;
  const ry = Math.abs(b * s.sy) + 0.004;
  const SEG = 8, TUBE = 3;
  const base = groups.dark.pos.length / 3;
  for (let i = 0; i < SEG; i += 1) {
    const th = (i / SEG) * Math.PI * 2;
    const cz = Math.cos(th) * rz, cy = Math.sin(th) * ry + s.lift;
    for (let k = 0; k < TUBE; k += 1) {
      const ph = (k / TUBE) * Math.PI * 2;
      const rr = 0.0045;
      // tube: offset outward from the neck axis and along x
      groups.dark.pos.push(s.x + Math.sin(ph) * rr, cy + Math.cos(ph) * rr * Math.sin(th), cz + Math.cos(ph) * rr * Math.cos(th));
      groups.dark.uv.push(0.5, 0.5);
    }
  }
  for (let i = 0; i < SEG; i += 1) {
    for (let k = 0; k < TUBE; k += 1) {
      const i0 = base + i * TUBE + k, i1 = base + i * TUBE + ((k + 1) % TUBE);
      const i2 = base + ((i + 1) % SEG) * TUBE + k, i3 = base + ((i + 1) % SEG) * TUBE + ((k + 1) % TUBE);
      groups.dark.idx.push(i0, i2, i1, i1, i2, i3);
    }
  }
}

// ---- normals and output ----------------------------------------------------
function finish(g) {
  const n = new Array(g.pos.length).fill(0);
  for (let i = 0; i < g.idx.length; i += 3) {
    const i0 = g.idx[i] * 3, i1 = g.idx[i + 1] * 3, i2 = g.idx[i + 2] * 3;
    const ux = g.pos[i1] - g.pos[i0], uy = g.pos[i1 + 1] - g.pos[i0 + 1], uz = g.pos[i1 + 2] - g.pos[i0 + 2];
    const vx = g.pos[i2] - g.pos[i0], vy = g.pos[i2 + 1] - g.pos[i0 + 1], vz = g.pos[i2 + 2] - g.pos[i0 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const idx of [i0, i1, i2]) { n[idx] += nx; n[idx + 1] += ny; n[idx + 2] += nz; }
  }
  for (let i = 0; i < n.length; i += 3) {
    const len = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= len; n[i + 1] /= len; n[i + 2] /= len;
  }
  return n;
}

const buf = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
const mesh = doc.createMesh("sandbag_" + shape);
let total = 0;
for (const [name, g, material] of [["cloth", groups.cloth, cloth], ["dark", groups.dark, dark]]) {
  if (!g.idx.length) continue;
  const n = finish(g);
  const prim = doc.createPrimitive()
    .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array(g.pos)).setBuffer(buf))
    .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(new Float32Array(n)).setBuffer(buf))
    .setAttribute("TEXCOORD_0", doc.createAccessor().setType("VEC2").setArray(new Float32Array(g.uv)).setBuffer(buf))
    .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(g.idx)).setBuffer(buf))
    .setMaterial(material);
  mesh.addPrimitive(prim);
  total += g.idx.length / 3;
}
doc.createScene("scene").addChild(doc.createNode("sandbag_" + shape).setMesh(mesh));
await new NodeIO().write(outPath, doc);
console.log(`wrote ${outPath}: ${total} triangles (cloth ${groups.cloth.idx.length / 3}, dark ${groups.dark.idx.length / 3}), ${LEN}x${HEI}x${WID} m, ${shape}`);
