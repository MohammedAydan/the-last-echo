// Build a bell tent whose shape comes from its scan.
//
// A straight lathe throws away the only thing the scan knows that a cone does
// not: the way the canvas actually hangs. So the lathe is only the reference
// surface. Every vertex is then pushed along its radius by the deviation the
// scan itself shows at the same height and angle, which puts the real folds
// back into clean, welded geometry.
import { Document } from '@gltf-transform/core';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import sharp from 'sharp';

/** One full turn of the strands, in metres. Must match cord.ts. */
const LAY_METRES = 0.085;

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [srcPath, outPath, diameterArg, heightArg] = process.argv.slice(2);
const D = Number(diameterArg || 3.0);
const H = Number(heightArg || 2.6);
const R = D / 2;
const WALL_H = 1.6;              // the straight wall a bell tent stands on
const PEG_OUT = 1.0;             // pegs a metre out from the wall
const DOOR_W = 0.8, DOOR_H = 1.65;

// --- the reference surface ---------------------------------------------------
const radiusAt = (y) => (y <= WALL_H ? R : Math.max(0, R * (1 - (y - WALL_H) / (H - WALL_H))));

// The reference surface above is a straight taper from the eave to the apex,
// and a straight taper is a cone: it is what a tent looks like with no canvas
// on it. Three things move the canvas off that line, and all three are radial,
// so the lathe keeps its topology and its triangle count.
//
//   sag   eight guy ropes pull at eight points and the fabric between them
//         carries its own weight, so the roof dips between the ropes. Deepest
//         halfway up the slope, nothing at the eave (the wall is pegged) and
//         nothing at the pole (the canvas is gathered).
//   oval  a pegged-out tent is not a circle in plan: it is wider across the
//         door than it is deep.
//   crown the canvas gathers at the pole instead of tapering to a point, so
//         the last ring stands off the axis and the pole leaves from a small
//         flat gathering.
const SAG = 0.045, OVAL = 0.03, CROWN = 0.22, CONCAVE = 0.05;
const canvasShape = (y, a) => {
  const t = Math.min(1, Math.max(0, (y - WALL_H) / (H - WALL_H)));
  const roof = y <= WALL_H ? 0 : Math.sin(Math.PI * Math.pow(t, 0.85));
  const dip = 1 - SAG * (0.5 - 0.5 * Math.cos(8 * a)) * roof;
  const oval = 1 + OVAL * -Math.cos(2 * a);
  // Concave, not straight: the canvas between the eave and the pole carries its
  // own weight, so the slope sags inward halfway up.
  const concave = 1 - CONCAVE * Math.sin(Math.PI * Math.pow(t, 0.9)) * (y <= WALL_H ? 0 : 1);
  return dip * oval * concave;
};
const crownFloor = (y, rad) => {
  const from = WALL_H + 0.85 * (H - WALL_H);
  if (y <= from) return rad;
  const lift = Math.min(1, (y - from) / (0.15 * (H - WALL_H)));
  return Math.max(rad, CROWN * lift);
};

// --- measure the scan's deviation from it ------------------------------------
const src = await io.read(srcPath);
const srcPrim = src.getRoot().listMeshes()[0].listPrimitives()[0];
const mat = srcPrim.getMaterial();
const SP = srcPrim.getAttribute('POSITION').getArray();
let minY = Infinity, maxY = -Infinity;
for (let i = 1; i < SP.length; i += 3) { minY = Math.min(minY, SP[i]); maxY = Math.max(maxY, SP[i]); }
const SH = maxY - minY;

// the scan was normalised to the same diameter, but its wall is a little inside
// the target: scale it up so the wall sits on R, then measure what is left
let wallSum = 0, wallN = 0;
for (let i = 0; i < SP.length; i += 3) {
  const y01 = (SP[i + 1] - minY) / SH;
  if (y01 > 0.08 && y01 < 0.25) { wallSum += Math.hypot(SP[i], SP[i + 2]); wallN += 1; }
}
const k = wallN ? R / (wallSum / wallN) : 1;

const NY = 16, NA = 32;
const cells = Array.from({ length: NY * NA }, () => []);
for (let i = 0; i < SP.length; i += 3) {
  const x = SP[i] * k, y = (SP[i + 1] - minY) * k, z = SP[i + 2] * k;
  const y01 = Math.min(0.999, y / H);
  const a = (Math.atan2(z, x) + Math.PI) / (2 * Math.PI);
  const by = Math.floor(y01 * NY), ba = Math.min(NA - 1, Math.floor(a * NA));
  const dev = Math.hypot(x, z) - radiusAt(y01 * H);
  cells[by * NA + ba].push(dev);
}
const raw = cells.map((list) => {
  if (!list.length) return null;
  list.sort((p, q) => p - q);
  return list[Math.floor(list.length / 2)];
});
const grid = new Array(NY * NA).fill(0);
for (let by = 0; by < NY; by += 1) {
  for (let ba = 0; ba < NA; ba += 1) {
    let sum = 0, n = 0;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let da = -1; da <= 1; da += 1) {
        const v = raw[((by + dy + NY) % NY) * NA + ((ba + da + NA) % NA)];
        if (v !== null) { sum += v; n += 1; }
      }
    }
    grid[by * NA + ba] = n ? Math.max(-0.07, Math.min(0.07, sum / n)) : 0;
  }
}
const deviation = (y, x, z) => {
  const y01 = Math.min(0.999, Math.max(0, y / H));
  const a = (Math.atan2(z, x) + Math.PI) / (2 * Math.PI);
  const by = Math.min(NY - 1, Math.floor(y01 * NY));
  const ba = Math.min(NA - 1, Math.floor(a * NA));
  // the folds are a wall phenomenon; fading them out up the cone keeps the
  // eave line clean instead of letting it read as a hat brim
  const taper = y01 <= WALL_H / H ? 1 : 1 - 0.55 * ((y01 - WALL_H / H) / (1 - WALL_H / H));
  return grid[by * NA + ba] * taper;
};

// --- the surface -------------------------------------------------------------
// Rings are placed explicitly so one of them sits exactly on the eave: the cone
// then starts from the wall's own top ring and converges to a point, which is
// what stops the eave reading as a hat brim.
const SEG = 32;
const WALL_RINGS = 8, CONE_RINGS = 10;
const pos = [], uv = [], idx = [];
const ringStart = [], ringY = [];
const UV_ACROSS = 8, UV_UP = 5;
for (let r = 0; r <= WALL_RINGS; r += 1) {
  const y = (r / WALL_RINGS) * WALL_H;
  ringY.push(y); ringStart.push(pos.length / 3);
  for (let s = 0; s < SEG; s += 1) {
    const a = (s / SEG) * Math.PI * 2;
    const cx = Math.cos(a), cz = Math.sin(a);
    const base = radiusAt(y);
    const shaped = Math.max(0.02, base + deviation(y, cx * base, cz * base)) * canvasShape(y, a);
    const rad = crownFloor(y, shaped);
    pos.push(cx * rad, y, cz * rad);
    uv.push((s / SEG) * UV_ACROSS, (y / H) * UV_UP);
  }
}
// the eave ring, per segment: the cone is welded to exactly these radii
const eaveIdx = ringStart[WALL_RINGS];
const eaveR = [];
for (let s = 0; s < SEG; s += 1) {
  const v = (eaveIdx + s) * 3;
  eaveR.push(Math.hypot(pos[v], pos[v + 2]));
}
const coneTop = 0.97;
for (let c = 1; c <= CONE_RINGS; c += 1) {
  const t = 0.04 + ((c - 1) / (CONE_RINGS - 1)) * (coneTop - 0.04);
  const y = WALL_H + t * (H - WALL_H);
  ringY.push(y); ringStart.push(pos.length / 3);
  for (let s = 0; s < SEG; s += 1) {
    const a = (s / SEG) * Math.PI * 2;
    const rad = crownFloor(y, Math.max(0.01, eaveR[s] * (1 - t)) * canvasShape(y, a));
    pos.push(Math.cos(a) * rad, y, Math.sin(a) * rad);
    uv.push((s / SEG) * UV_ACROSS, (y / H) * UV_UP);
  }
}
const RINGS = ringStart.length - 1;
for (let r = 0; r < RINGS; r += 1) {
  const yMid = (ringY[r] + ringY[r + 1]) / 2;
  for (let s = 0; s < SEG; s += 1) {
    const s2 = (s + 1) % SEG;
    const aMid = ((s + 0.5) / SEG) * Math.PI * 2;
    const xMid = Math.cos(aMid) * radiusAt(yMid), zMid = Math.sin(aMid) * radiusAt(yMid);
    if (zMid > 0 && Math.abs(xMid) < DOOR_W / 2 && yMid < DOOR_H) continue;
    const a0 = ringStart[r] + s, a1 = ringStart[r] + s2;
    const b0 = ringStart[r + 1] + s, b1 = ringStart[r + 1] + s2;
    idx.push(a0, b0, b1, a0, b1, a1);
  }
}
// a single apex point, so the ridge is pointed and the pole leaves from one place
const apex = pos.length / 3;
pos.push(0, H, 0); uv.push(0.5, UV_UP);
for (let s = 0; s < SEG; s += 1) idx.push(ringStart[RINGS] + s, apex, ringStart[RINGS] + (s + 1) % SEG);
// --- the door has thickness --------------------------------------------------
// The opening was cut out of the canvas, but the canvas has no thickness, so
// the cut left an edge of nothing and from in front the door is a hole in a
// sheet with a second sheet behind it. A tent door has a jamb, a head and a
// sill, and the light that gets in through it falls on those faces. Four
// strips run from the canvas back to the lining: thirty-two triangles.
{
  const hx = DOOR_W / 2;
  const STEPS = 4;
  // The canvas radius at the door, taken from the lathe rather than from R: the
  // scan's canvas stands a few centimetres inside the nominal wall.
  const doorR = (y) => radiusAt(y) * canvasShape(y, Math.PI / 2);
  const zAt = (x, y, inset) => {
    const r = Math.max(0.3, doorR(y) - inset);
    return Math.sqrt(Math.max(0.04, r * r - x * x));
  };
  const strip = (edge) => {
    const base = pos.length / 3;
    for (let s = 0; s <= STEPS; s += 1) {
      const [x, y] = edge(s / STEPS);
      pos.push(x, y, zAt(x, y, 0), x, y, zAt(x, y, LINING_INSET));
      uv.push(0, 0, 0, 0);
    }
    for (let s = 0; s < STEPS; s += 1) {
      const a0 = base + s * 2, a1 = a0 + 1, b0 = a0 + 2, b1 = a0 + 3;
      idx.push(a0, a1, b1, a0, b1, b0);
    }
  };
  strip((u) => [-hx + 2 * hx * u, 0.02]);
  strip((u) => [-hx + 2 * hx * u, DOOR_H]);
  strip((u) => [-hx, 0.02 + (DOOR_H - 0.02) * u]);
  strip((u) => [hx, 0.02 + (DOOR_H - 0.02) * u]);
}
const body = { pos: pos.slice(), uv: uv.slice(), idx: idx.slice() };

// --- an inner lining, so the door shows canvas and not a void ----------------
const lining = { pos: [], uv: [], idx: [] };
{
  const SEGL = 16, RINGSL = 8, inset = 0.3;
  const start = [];
  for (let r = 0; r <= RINGSL; r += 1) {
    const y = (r / RINGSL) * H * 0.92;
    start.push(lining.pos.length / 3);
    for (let s = 0; s < SEGL; s += 1) {
      const a = (s / SEGL) * Math.PI * 2;
      const rad = Math.max(0.02, radiusAt(y) - inset);
      lining.pos.push(Math.cos(a) * rad, y, Math.sin(a) * rad);
      lining.uv.push((s / SEGL) * 4, (y / H) * 2);
    }
  }
  for (let r = 0; r < RINGSL; r += 1) {
    for (let s = 0; s < SEGL; s += 1) {
      const s2 = (s + 1) % SEGL;
      const a0 = start[r] + s, a1 = start[r] + s2, b0 = start[r + 1] + s, b1 = start[r + 1] + s2;
      lining.idx.push(a0, a1, b1, a0, b1, b0);   // wound inward
    }
  }
}

// --- a back panel 0.5 m inside the door: something to see, not a hole -------
{
  const z = 0.9, x0 = -0.95, x1 = 0.95, y1 = 1.75;
  const b = lining.pos.length / 3;
  lining.pos.push(x0, 0, z, x1, 0, z, x1, y1, z, x0, y1, z);
  lining.uv.push(0, 0, 1.5, 0, 1.5, 1.5, 0, 1.5);
  lining.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
}

// --- a flap that hangs: hinged at the top edge only, bowing outward ----------
function drapeFlap(side) {
  const out = { pos: [], uv: [], idx: [] };
  const COLS = 3, ROWS = 4;
  const hx = side * DOOR_W / 2;
  const zAt = (y) => Math.sqrt(Math.max(radiusAt(y) ** 2 - hx ** 2, 0.01));
  const grid2 = [];
  for (let r = 0; r <= ROWS; r += 1) {
    const t = r / ROWS;                       // 0 at the top, 1 at the ground
    const y = DOOR_H * (1 - t);
    const row = [];
    for (let c = 0; c <= COLS; c += 1) {
      const u = c / COLS;
      // the hem swings out further than the hinge: cloth hangs and bows
      const swing = side * (0.04 + 0.30 * t * t) * DOOR_W * u;
      const zBow = 0.10 * Math.sin(Math.PI * u) * (0.4 + 0.6 * t);
      row.push([hx * 0.94 + swing, y + 0.02 * Math.sin(Math.PI * u), zAt(y) + zBow + 0.01 * t]);
    }
    grid2.push(row);
  }
  for (let r = 0; r <= ROWS; r += 1) for (let c = 0; c <= COLS; c += 1) {
    const p = grid2[r][c];
    out.pos.push(...p);
    out.uv.push((c / COLS) * 0.8, (1 - r / ROWS) * 1.2);
  }
  const at = (r, c) => r * (COLS + 1) + c;
  for (let r = 0; r < ROWS; r += 1) for (let c = 0; c < COLS; c += 1) {
    out.idx.push(at(r, c), at(r + 1, c), at(r + 1, c + 1), at(r, c), at(r + 1, c + 1), at(r, c + 1));
  }
  return out;
}
const flaps = { pos: [], uv: [], idx: [] };
for (const side of [-1, 1]) {
  const f = drapeFlap(side);
  const base = flaps.pos.length / 3;
  flaps.pos.push(...f.pos); flaps.uv.push(...f.uv);
  for (const i of f.idx) flaps.idx.push(i + base);
}

// --- pole, guys and pegs -----------------------------------------------------
function tube(list, from, to, radius, sides = 5) {
  const [ax, ay, az] = from, [bx, by, bz] = to;
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const len = Math.hypot(dx, dy, dz) || 1e-6;
  const ux = dx / len, uy = dy / len, uz = dz / len;
  let nx = 0, ny = 0, nz = 1;
  if (Math.abs(uz) > 0.9) { nx = 1; nz = 0; }
  let tx = uy * nz - uz * ny, ty = uz * nx - ux * nz, tz = ux * ny - uy * nx;
  const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
  const bx2 = uy * tz - uz * ty, by2 = uz * tx - ux * tz, bz2 = ux * ty - uy * tx;
  const base = list.pos.length / 3;
  list.v = (list.v ?? 0);
  for (let s = 0; s < sides; s += 1) {
    const a = (s / sides) * Math.PI * 2;
    const ox = (tx * Math.cos(a) + bx2 * Math.sin(a)) * radius;
    const oy = (ty * Math.cos(a) + by2 * Math.sin(a)) * radius;
    const oz = (tz * Math.cos(a) + bz2 * Math.sin(a)) * radius;
    list.pos.push(ax + ox, ay + oy, az + oz, bx + ox, by + oy, bz + oz);
    // u once around the tube, v along it in lay-lengths: the convention the
    // runtime's cord.ts uses for the ropes it builds in code, so one rope
    // material shows the same lay on a modelled guy rope and a generated one.
    list.uv.push(s / sides, list.v / LAY_METRES, s / sides, (list.v + len) / LAY_METRES);
  }
  for (let s = 0; s < sides; s += 1) {
    const a0 = base + s * 2, a1 = base + ((s + 1) % sides) * 2;
    list.idx.push(a0, a1, a1 + 1, a0, a1 + 1, a0 + 1);
  }
  list.v += len;
}
const wood = { pos: [], uv: [], idx: [] };
const rope = { pos: [], uv: [], idx: [] };
const PEG_R = R + PEG_OUT;
for (let i = 0; i < 8; i += 1) {
  const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
  const eaveRv = radiusAt(WALL_H) + deviation(WALL_H, Math.cos(a) * R, Math.sin(a) * R) + 0.01;
  // three segments with a little slack in the middle: a guy rope is not a stick
  const p0 = [Math.cos(a) * eaveRv, WALL_H, Math.sin(a) * eaveRv];
  const p2 = [Math.cos(a) * PEG_R, 0.02, Math.sin(a) * PEG_R];
  const mid = [(p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2 - 0.09, (p0[2] + p2[2]) / 2];
  const q1 = [(p0[0] + mid[0]) / 2, (p0[1] + mid[1]) / 2 - 0.035, (p0[2] + mid[2]) / 2];
  const q2 = [(mid[0] + p2[0]) / 2, (mid[1] + p2[1]) / 2 - 0.035, (mid[2] + p2[2]) / 2];
  tube(rope, p0, q1, 0.022, 4);
  tube(rope, q1, mid, 0.022, 4);
  tube(rope, mid, q2, 0.022, 4);
  tube(rope, q2, p2, 0.022, 4);
  tube(wood, [Math.cos(a) * PEG_R, -0.12, Math.sin(a) * PEG_R], [Math.cos(a) * (PEG_R - 0.06), 0.17, Math.sin(a) * (PEG_R - 0.06)], 0.024, 5);
}
tube(wood, [0, H - 0.35, 0], [0, H + 0.40, 0], 0.030, 6);

// --- assemble ----------------------------------------------------------------
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene();
const mesh = doc.createMesh('tent_bell');
const canvasMat = doc.createMaterial('mat.fabric.canvas_01').setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(0.95).setMetallicFactor(0).setDoubleSided(true);
let canvasTex = null;
if (mat.getBaseColorTexture()) {
  const img = await sharp(Buffer.from(mat.getBaseColorTexture().getImage())).resize(512, 512, { fit: 'fill' }).jpeg({ quality: 82 }).toBuffer();
  canvasTex = new Uint8Array(img);
  canvasMat.setBaseColorTexture(doc.createTexture('canvas').setMimeType('image/jpeg').setImage(canvasTex));
}
const liningMat = doc.createMaterial('mat.fabric.canvas_lining').setBaseColorFactor([0.58, 0.52, 0.43, 1]).setEmissiveFactor([0.24, 0.21, 0.17]).setRoughnessFactor(0.98).setMetallicFactor(0).setDoubleSided(true);
if (canvasTex) liningMat.setBaseColorTexture(doc.createTexture('canvas_lining').setMimeType('image/jpeg').setImage(canvasTex));
const woodMat = doc.createMaterial('mat.wood.pole').setBaseColorFactor([0.30, 0.20, 0.12, 1]).setRoughnessFactor(0.85).setMetallicFactor(0);
const ropeMat = doc.createMaterial('mat.rope.hemp').setBaseColorFactor([0.34, 0.35, 0.37, 1]).setRoughnessFactor(0.95).setMetallicFactor(0);
// Angle-weighted vertex normals, welded by position.
//
// These were missing from every primitive this script wrote: the canvas, the
// lining, the flaps, the poles and the ropes all shipped with positions and
// UVs and nothing else, so the shader had no surface to light and each of them
// read as a flat cut-out of a tent. A normal costs no triangle and no draw.
function normalsFor(posList, idxList) {
  const weld = new Map();
  const key = (i) => `${posList[i * 3].toFixed(4)},${posList[i * 3 + 1].toFixed(4)},${posList[i * 3 + 2].toFixed(4)}`;
  for (let i = 0; i < posList.length / 3; i += 1) {
    const k = key(i);
    if (!weld.has(k)) weld.set(k, []);
    weld.get(k).push(i);
  }
  const acc = new Float64Array(posList.length);
  for (let t = 0; t < idxList.length; t += 3) {
    const [a, b, c] = [idxList[t], idxList[t + 1], idxList[t + 2]];
    const P = (i) => [posList[i * 3], posList[i * 3 + 1], posList[i * 3 + 2]];
    const [pa, pb, pc] = [P(a), P(b), P(c)];
    const e1 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const e2 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const len = Math.hypot(...n);
    if (len < 1e-12) continue;
    const un = [n[0] / len, n[1] / len, n[2] / len];
    for (const [p, q, r] of [[a, b, c], [b, c, a], [c, a, b]]) {
      const u = [P(q)[0] - P(p)[0], P(q)[1] - P(p)[1], P(q)[2] - P(p)[2]];
      const v = [P(r)[0] - P(p)[0], P(r)[1] - P(p)[1], P(r)[2] - P(p)[2]];
      const lu = Math.hypot(...u), lv = Math.hypot(...v);
      const cosang = Math.min(1, Math.max(-1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (lu * lv || 1)));
      const ang = Math.acos(cosang);
      acc[p * 3] += un[0] * ang; acc[p * 3 + 1] += un[1] * ang; acc[p * 3 + 2] += un[2] * ang;
    }
  }
  const out = new Float32Array(posList.length);
  for (let i = 0; i < posList.length / 3; i += 1) {
    let nx = 0, ny = 0, nz = 0;
    for (const j of weld.get(key(i))) { nx += acc[j * 3]; ny += acc[j * 3 + 1]; nz += acc[j * 3 + 2]; }
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) {
      const rl = Math.hypot(posList[i * 3], posList[i * 3 + 2]);
      out[i * 3] = rl > 1e-9 ? posList[i * 3] / rl : 0;
      out[i * 3 + 1] = rl > 1e-9 ? 0 : 1;
      out[i * 3 + 2] = rl > 1e-9 ? posList[i * 3 + 2] / rl : 0;
      continue;
    }
    out[i * 3] = nx / len; out[i * 3 + 1] = ny / len; out[i * 3 + 2] = nz / len;
  }
  return out;
}

function part(list, material) {
  const p = doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(list.pos)).setBuffer(buffer))
    .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(normalsFor(list.pos, list.idx)).setBuffer(buffer))
    .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(list.uv)).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(list.idx)).setBuffer(buffer));
  mesh.addPrimitive(p);
  return list.idx.length / 3;
}
let tris = 0;
tris += part(body, canvasMat);
tris += part(lining, liningMat);
tris += part(flaps, canvasMat);
tris += part(wood, woodMat);
tris += part(rope, ropeMat);
scene.addChild(doc.createNode('tent_bell').setMesh(mesh));
doc.getRoot().setDefaultScene(scene);
await doc.transform(prune());
await io.write(outPath, doc);
const devMax = Math.max(...grid.map(Math.abs));
console.log(`${outPath}: ${Math.round(tris)} tris, wall ${WALL_H} m + cone to ${H} m, wall radius ${R}, scan scale ${k.toFixed(3)}, deviation +-${devMax.toFixed(3)} m, pegs ${PEG_R} m out`);
