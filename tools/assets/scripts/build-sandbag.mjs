// A filled sandbag is a cushion of sand, not a slab.
//
// Bulged through the middle, sagging across the top where the fill settled,
// corners pulled down by their own weight, a 1.5 cm seam with uneven stitch
// dashes, a gathered end folded back on itself and tied with a cord, and a dirt
// gradient and tint baked into vertex colours so a pile of them is not one
// repeated object.
//
//   node tools/assets/scripts/build-sandbag.mjs <material.glb> <out.glb> [L] [H] [W] [seg] [rings] <variant>
//
// variant: inflated | compressed | slumped | flat
import { NodeIO } from "@gltf-transform/core";

const [matPath, outPath, L = "0.55", H = "0.15", W = "0.30", seg = "20", rings = "12", variant = "inflated"] = process.argv.slice(2);
const LEN = +L, HEI = +H, WID = +W;
const M = +seg;
const K = +rings;
const TILE = 0.35; // metres per texture repeat, matches make-hessian.mjs

const a = LEN / 2, b = HEI / 2, c = WID / 2;
const R = Math.min(0.025, b * 0.6, c * 0.4);
const CAP = Math.min(0.05, LEN * 0.12);
const TIE = Math.min(0.075, LEN * 0.16);

// Four bags, because eighty-six identical ones read as a clone stamp.
const VARIANTS = {
  inflated: { sy: 1.00, sz: 1.02, mid: 1.00, dip: 0.35, droop: 0.5, tilt: 0.00, tint: [1.00, 0.99, 0.96] },
  compressed: { sy: 0.62, sz: 1.10, mid: 0.55, dip: 1.00, droop: 1.0, tilt: 0.00, tint: [0.97, 0.95, 0.91] },
  slumped: { sy: 0.84, sz: 1.05, mid: 0.75, dip: 0.60, droop: 0.8, tilt: 0.045, tint: [0.98, 0.96, 0.92] },
  flat: { sy: 0.52, sz: 1.14, mid: 0.45, dip: 1.20, droop: 1.2, tilt: 0.00, tint: [1.00, 0.98, 0.94] },
};
const V = VARIANTS[variant] ?? VARIANTS.inflated;

const doc = await new NodeIO().read(matPath);
for (const mesh of doc.getRoot().listMeshes()) mesh.dispose();
for (const node of doc.getRoot().listNodes()) node.dispose();
for (const scene of doc.getRoot().listScenes()) scene.dispose();
const mats = doc.getRoot().listMaterials();
const cloth = mats[0];
const dark = mats[1] ?? mats[0];

const SKIP = new Set((process.env.SKIP || "").split(","));
const groups = {
  cloth: { pos: [], uv: [], col: [], idx: [] },
  dark: { pos: [], uv: [], col: [], idx: [] },
  cord: { pos: [], uv: [], col: [], idx: [] },
};
// the cord is jute rope, not the same thread as the stitching
const cordMat = dark.clone().setName("mat.fabric.hessian_cord_01").setBaseColorFactor([0.20, 0.155, 0.10, 1]);

function roundedRect(cw, ch, r) {
  const pts = [];
  const arc = (cz, cy, from, to) => {
    const n = 6;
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
const hingeX = a - 0.028;
const PINCH_X = a - 0.055;

function station(i) {
  const t = i / K;
  const x = -a + 2 * a * t;
  const fromEnd = Math.min(x + a, a - x);
  const endT = fromEnd >= CAP ? 1 : 0.72 + 0.28 * Math.sqrt(Math.max(0, 1 - Math.pow((CAP - fromEnd) / CAP, 2)));
  const mid = Math.sin(Math.PI * t);
  const tie = smooth((x - (a - TIE)) / TIE);
  // sand bulges the middle out and the ends taper into the seam
  // the neck is gathered where the cord goes, not only at the very tip
  const pinch = Math.exp(-Math.pow((x - PINCH_X) / 0.030, 2));
  const sz = V.sz * endT * (1 + 0.09 * V.mid * mid) * (1 - 0.62 * tie) * (1 - 0.52 * pinch);
  const sy = V.sy * endT * (1 + 0.10 * V.mid * mid) * (1 - 0.30 * tie) * (1 - 0.36 * pinch);
  let lift = -V.tilt * Math.pow(Math.max(0, t - 0.3) / 0.7, 2);
  // past the tie the cloth flattens and lies down: no x displacement, so the
  // surface never folds back through itself
  if (x > hingeX) {
    const g = smooth((x - hingeX) / (a - hingeX));
    return { x, sz: sz * (1 - 0.18 * g), sy: sy * (1 - 0.30 * g), tie, lift: lift - 0.30 * b * V.sy * g * g, t, mid };
  }
  const droopStart = a - TIE * 1.8;
  if (x > droopStart) {
    const g = (x - droopStart) / (a - droopStart);
    lift -= 0.030 * g * g;
  }
  return { x, sz, sy, tie, lift, t, mid };
}

const st = [];
for (let i = 0; i <= K; i += 1) st.push(station(i));

// the gathered end folds back over the top of the bag
// The gathered end folds back on itself: the tail is pulled back and dropped
// instead of being rotated, because rotating a closed tube tears it open.
function fold(x, y) {
  // the gathered end is shaped by the station taper and a separate tongue
  // strip. Deforming the tube itself tore it open at the top.
  return [x, y];
}

const DIRT = [0.34, 0.29, 0.22];
const tint = (col, f) => [col[0] * f[0], col[1] * f[1], col[2] * f[2]];
function clothColour(y, x, z) {
  const h = Math.max(0, Math.min(1, (y + b * V.sy) / (2 * b * V.sy)));
  const clean = smooth((h - 0.02) / 0.38);
  const stain = 1 + 0.05 * Math.sin(x * 37.1 + z * 23.7);
  const base = [
    DIRT[0] + (1 - DIRT[0]) * clean,
    DIRT[1] + (1 - DIRT[1]) * clean,
    DIRT[2] + (1 - DIRT[2]) * clean,
  ];
  // COLOR_0 is a normalised attribute: anything over 1 fails the Khronos
  // validator, and the stain multiplier pushes it there
  const clamp = (v) => Math.max(0, Math.min(1, v));
  return [clamp(base[0] * V.tint[0] * stain), clamp(base[1] * V.tint[1] * stain), clamp(base[2] * V.tint[2] * stain), 1];
}

for (let i = 0; i <= K; i += 1) {
  const s = st[i];
  for (let j = 0; j < M; j += 1) {
    const [pz, py, arc] = section.pts[j];
    const theta = (j / M) * Math.PI * 2;
    const gather = 1 + 0.09 * Math.sin(5 * theta) * s.tie;
    const corner = Math.pow(Math.abs(pz / c), 4) * Math.pow(Math.abs(py / b), 4);
    const crease = 1 - 0.05 * corner;
    const z = pz * s.sz * gather * crease;
    let y = py * s.sy * gather * crease + s.lift;
    // the fill settled: the top sags through the middle, the bottom stays flat
    if (py > 0) y -= 0.014 * V.dip * Math.pow(py / b, 1.5) * s.mid;
    // the four corners hang lower than the rest of the bag
    y -= 0.011 * V.droop * Math.pow(Math.abs(pz / c), 3) * Math.pow(Math.abs(py / b), 2);
    // low-frequency lumps from being handled
    y += 0.0024 * Math.sin((s.x / 0.19) * Math.PI * 2 + 1.1) * Math.cos((z / 0.13) * Math.PI * 2) * (Math.abs(py) / b);
    const [fx, fy] = fold(s.x, y);
    groups.cloth.pos.push(fx, fy, z);
    groups.cloth.uv.push(arc / TILE, (s.x + a) / TILE);
    groups.cloth.col.push(...clothColour(fy, fx, z));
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
  const [fx, fy] = fold(s.x, s.lift);
  groups.cloth.pos.push(fx, fy, 0);
  groups.cloth.uv.push(0.5, 0.5);
  groups.cloth.col.push(...clothColour(fy, fx, 0));
  // the cap has to face out of the tube: pick the winding from the geometry
  // instead of trusting the section's point order
  const gp = (k) => [groups.cloth.pos[k * 3], groups.cloth.pos[k * 3 + 1], groups.cloth.pos[k * 3 + 2]];
  const c0 = gp(centre), p0 = gp(i * M), p1 = gp(i * M + 1);
  const ux = p0[0] - c0[0], uy = p0[1] - c0[1], uz = p0[2] - c0[2];
  const vx = p1[0] - c0[0], vy = p1[1] - c0[1], vz = p1[2] - c0[2];
  const nx = uy * vz - uz * vy;
  const wantPositive = i === K; // the far cap faces +x, the near one faces -x
  const forward = wantPositive ? nx > 0 : nx < 0;
  for (let j = 0; j < M; j += 1) {
    const p = i * M + j, q = i * M + ((j + 1) % M);
    if (forward) groups.cloth.idx.push(centre, p, q); else groups.cloth.idx.push(centre, q, p);
  }
}

// ---- seam: 1.5 cm band around the top face, stitched unevenly --------------
const seamStart = -a + CAP * 0.9;
const seamEnd = hingeX - 0.045;
const zTop = (c - R) * 0.97;
const topY = (x) => {
  const t = (x + a) / (2 * a);
  const s = station(t * K);
  return b * s.sy + s.lift - 0.014 * V.dip * s.mid;
};
const NS = 10;
const loop = [];
for (let i = 0; i <= NS; i += 1) loop.push([seamStart + ((seamEnd - seamStart) * i) / NS, zTop]);
for (let i = 0; i <= NS; i += 1) loop.push([seamEnd - ((seamEnd - seamStart) * i) / NS, -zTop]);
// height of the cloth surface at (x, z): the band has to sit on it, not float
function surfaceY(x, zz) {
  const t = (x + a) / (2 * a);
  const s = station(t * K);
  const top = [];
  for (let j = 0; j < M; j += 1) {
    const [pz, py] = section.pts[j];
    if (py < 0) continue;
    const theta = (j / M) * Math.PI * 2;
    const gather = 1 + 0.09 * Math.sin(5 * theta) * s.tie;
    const crease = 1 - 0.05 * Math.pow(Math.abs(pz / c), 4) * Math.pow(Math.abs(py / b), 4);
    top.push([pz * s.sz * gather * crease, py * s.sy * gather * crease + s.lift - 0.014 * V.dip * Math.pow(py / b, 1.5) * s.mid]);
  }
  top.sort((p, q) => p[0] - q[0]);
  if (zz <= top[0][0]) return top[0][1];
  for (let i = 1; i < top.length; i += 1) {
    if (zz <= top[i][0]) {
      const f = (zz - top[i - 1][0]) / Math.max(1e-6, top[i][0] - top[i - 1][0]);
      return top[i - 1][1] + (top[i][1] - top[i - 1][1]) * f;
    }
  }
  return top[top.length - 1][1];
}
const bandBase = groups.cloth.pos.length / 3;
const HALF = 0.0075;
for (const [x, z] of loop) {
  // the band has to follow the folded end, or it lifts off the cloth
  const inward = z > 0 ? -1 : 1;
  for (const zz of [z, z + inward * HALF * 2]) {
    const [bx, by] = fold(x, surfaceY(x, zz) + 0.0035);
    groups.cloth.pos.push(bx, by, zz);
    groups.cloth.uv.push(0, (x + a) / TILE);
    groups.cloth.col.push(...clothColour(by, bx, zz));
  }
}
// the band is two runs along the top edges, not a closed loop: closing it
// draws a stripe straight across the bag's width at the near end
for (let i = 0; i < loop.length - 1; i += 1) {
  const n = i + 1;
  const a0 = bandBase + i * 2, b0 = a0 + 1, c0 = bandBase + n * 2, d0 = c0 + 1;
  groups.cloth.idx.push(a0, c0, b0, b0, c0, d0);
}
// stitch dashes: uneven spacing, raised, dark thread
const stitches = [];
for (const side of [0, 1]) {
  let x = seamStart + 0.008;
  let k = 0;
  while (x < seamEnd - 0.008) {
    stitches.push([x, side]);
    k += 1;
    // hand-fed machine: the spacing wanders between 16 and 26 mm
    x += 0.016 + 0.010 * (0.5 + 0.5 * Math.sin(k * 2.7 + side * 1.3));
  }
}
for (const [x, side] of (SKIP.has("band") ? [] : stitches)) {
  const z = (side === 0 ? zTop : -zTop) - (side === 0 ? HALF * 0.9 : -HALF * 0.9);
  const [sx, sy] = fold(x, surfaceY(x, z) + 0.0062);
  const y = sy;
  const base = groups.dark.pos.length / 3;
  const w = 0.006, h = 0.0035;
  for (const [dx, dz] of [[-w, -h], [w, -h], [w, h], [-w, h]]) {
    groups.dark.pos.push(sx + dx, y, z + dz);
    groups.dark.uv.push(0.5, 0.5);
    groups.dark.col.push(1, 1, 1, 1);
  }
  groups.dark.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
}

// ---- cord ------------------------------------------------------------------
// A closed ring that follows the section outline: 8-sided tube, no dive into
// the cloth (that left black wedges), and it only reaches below the neck where
// the pinched underside is already higher than the bag's own bottom.
const CORD_ON = process.env.CORD === "1";
function cordLoop(xc, tube) {
  const t = (xc + a) / (2 * a);
  const st = station(t * K);
  const ring = [];
  const n = 6;
  for (let i = 0; i < n; i += 1) {
    const th = (i / n) * Math.PI * 2;
    // walk the rounded-rect section by angle
    let best = null;
    for (let j = 0; j < M; j += 1) {
      const [pz, py] = section.pts[j];
      const ang = Math.atan2(py, pz);
      let d = Math.abs(ang - th);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if (!best || d < best.d) best = { d, pz, py, j };
    }
    const theta = (best.j / M) * Math.PI * 2;
    const gather = 1 + 0.09 * Math.sin(5 * theta) * st.tie;
    const crease = 1 - 0.05 * Math.pow(Math.abs(best.pz / c), 4) * Math.pow(Math.abs(best.py / b), 4);
    const z = best.pz * st.sz * gather * crease;
    const y = best.py * st.sy * gather * crease + st.lift;
    const lz = z, ly = y - st.lift;
    const len = Math.hypot(lz, ly) || 1;
    ring.push([z + (lz / len) * tube * 0.55, y + (ly / len) * tube * 0.55]);
  }
  const base = groups.cord.pos.length / 3;
  for (let i = 0; i < n; i += 1) {
    const p = ring[i], pp = ring[(i - 1 + n) % n], pn = ring[(i + 1) % n];
    let nz = pn[1] - pp[1], ny = -(pn[0] - pp[0]);
    const len = Math.hypot(nz, ny) || 1;
    nz /= len; ny /= len;
    if (nz * (p[0]) + ny * (p[1] - st.lift) < 0) { nz = -nz; ny = -ny; }
    for (let k = 0; k < 8; k += 1) {
      const ph = (k / 8) * Math.PI * 2;
      groups.cord.pos.push(xc + Math.sin(ph) * tube, p[1] + ny * Math.cos(ph) * tube, p[0] + nz * Math.cos(ph) * tube);
      groups.cord.uv.push(0.5, 0.5);
      groups.cord.col.push(1, 1, 1, 1);
    }
  }
  for (let i = 0; i < n; i += 1) {
    for (let k = 0; k < 8; k += 1) {
      const i0 = base + i * 8 + k, i1 = base + i * 8 + ((k + 1) % 8);
      const i2 = base + ((i + 1) % n) * 8 + k, i3 = base + ((i + 1) % n) * 8 + ((k + 1) % 8);
      groups.cord.idx.push(i0, i2, i1, i1, i2, i3);
    }
  }
}
function cordBlob(cx, cy, cz, r) {
  const base = groups.cord.pos.length / 3;
  const v = [[r, 0, 0], [-r, 0, 0], [0, r, 0], [0, -r, 0], [0, 0, r], [0, 0, -r]];
  for (const [dx, dy, dz] of v) {
    groups.cord.pos.push(cx + dx, cy + dy, cz + dz);
    groups.cord.uv.push(0.5, 0.5);
    groups.cord.col.push(1, 1, 1, 1);
  }
  for (const f of [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]]) {
    groups.cord.idx.push(base + f[0], base + f[1], base + f[2]);
  }
}
if (CORD_ON) {
  cordLoop(PINCH_X, 0.0082);
  cordLoop(PINCH_X - 0.018, 0.0082);
  cordLoop(PINCH_X - 0.036, 0.0082);
  const kn = station(((PINCH_X - 0.017 - a) / (2 * a) + 0.5) * K);
  cordBlob(PINCH_X - 0.017, Math.abs(b * kn.sy) + kn.lift + 0.004, 0.006, 0.011);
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
const mesh = doc.createMesh("sandbag_" + variant);
let total = 0;
for (const [name, g, material] of [["cloth", groups.cloth, cloth], ["dark", groups.dark, dark], ["cord", groups.cord, cordMat]]) {
  if (!g.idx.length) continue;
  const n = finish(g);
  const prim = doc.createPrimitive()
    .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array(g.pos)).setBuffer(buf))
    .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(new Float32Array(n)).setBuffer(buf))
    .setAttribute("TEXCOORD_0", doc.createAccessor().setType("VEC2").setArray(new Float32Array(g.uv)).setBuffer(buf))
    .setAttribute("COLOR_0", doc.createAccessor().setType("VEC4").setArray(new Float32Array(g.col)).setBuffer(buf))
    .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(g.idx)).setBuffer(buf))
    .setMaterial(material);
  mesh.addPrimitive(prim);
  total += g.idx.length / 3;
}
doc.createScene("scene").addChild(doc.createNode("sandbag_" + variant).setMesh(mesh));
await new NodeIO().write(outPath, doc);
console.log(`wrote ${outPath}: ${total} triangles (cloth ${groups.cloth.idx.length / 3}, stitch ${groups.dark.idx.length / 3}, cord ${groups.cord.idx.length / 3}), ${variant}`);
