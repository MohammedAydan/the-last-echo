// Dress a bell tent scan into something that reads as a tent: regular circular
// base, a door with two open flaps, a ridge pole through the apex, and eight
// guy ropes with pegs. Geometry comes from the scan; the dressings are built here.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [inPath, outPath, diameterArg, heightArg, budgetArg] = process.argv.slice(2);
const DIAMETER = Number(diameterArg || 3.0);
const HEIGHT = Number(heightArg || 2.6);
const BUDGET = Number(budgetArg || 3500);

const doc = await io.read(inPath);
const root = doc.getRoot();
const buffer = root.listBuffers()[0];
const mesh = root.listMeshes()[0];
const prim = mesh.listPrimitives()[0];
const pos = prim.getAttribute('POSITION');
const uv = prim.getAttribute('TEXCOORD_0');
const P = pos.getArray();
const U = uv ? uv.getArray() : null;
let I = prim.getIndices().getArray();

// --- normalise: footprint to DIAMETER, height to HEIGHT -----------------------
let minY = Infinity, maxY = -Infinity, maxR = 0;
for (let i = 0; i < P.length; i += 3) {
  minY = Math.min(minY, P[i + 1]); maxY = Math.max(maxY, P[i + 1]);
  maxR = Math.max(maxR, Math.hypot(P[i], P[i + 2]));
}
const sxz = DIAMETER / 2 / maxR;
const sy = HEIGHT / (maxY - minY);
for (let i = 0; i < P.length; i += 3) {
  P[i] *= sxz; P[i + 2] *= sxz;
  P[i + 1] = (P[i + 1] - minY) * sy;
}

// --- 1. cut the ragged skirt, then a level, regular circular hem -------------
{
  const CUT_Y = HEIGHT * 0.10;
  const trimmed = [];
  for (let t = 0; t < I.length; t += 3) {
    const ys = [P[I[t] * 3 + 1], P[I[t + 1] * 3 + 1], P[I[t + 2] * 3 + 1]];
    if (Math.min(...ys) < CUT_Y) continue;
    trimmed.push(I[t], I[t + 1], I[t + 2]);
  }
  I = trimmed;
}

const R = DIAMETER / 2;
const HEM = HEIGHT * 0.16;
let hemCount = 0;
for (let i = 0; i < P.length; i += 3) {
  if (P[i + 1] <= HEM) {
    const r = Math.hypot(P[i], P[i + 2]) || 1e-6;
    const k = R / r;
    P[i] *= k; P[i + 2] *= k; P[i + 1] = 0;
    hemCount += 1;
  }
}

// --- 3. door: cut a vertical opening and hang two flaps ----------------------
const DOOR_W = 0.8, DOOR_H = 1.65;
const inDoor = (x, y, z) => z > 0 && Math.abs(x) < DOOR_W / 2 && y < DOOR_H;
const kept = [];
let cut = 0;
for (let t = 0; t < I.length; t += 3) {
  const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
  const cx = (P[a] + P[b] + P[c]) / 3, cy = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, cz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
  if (inDoor(cx, cy, cz) && Math.hypot(cx, cz) > R * 0.55) { cut += 1; continue; }
  kept.push(I[t], I[t + 1], I[t + 2]);
}
I = kept;

// --- helpers for the dressing geometry --------------------------------------
const extra = [];  // {positions:[], indices:[], uvs:[], material}
function pushQuad(list, p0, p1, p2, p3, uvs) {
  const base = list.positions.length / 3;
  list.positions.push(...p0, ...p1, ...p2, ...p3);
  list.uvs.push(...uvs);
  list.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}
function addTube(list, from, to, radius, sides = 5) {
  const [ax, ay, az] = from, [bx, by, bz] = to;
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const len = Math.hypot(dx, dy, dz) || 1e-6;
  const ux = dx / len, uy = dy / len, uz = dz / len;
  // any vector not parallel to the axis
  let nx = 0, ny = 0, nz = 1;
  if (Math.abs(uz) > 0.9) { nx = 1; nz = 0; }
  let tx = uy * nz - uz * ny, ty = uz * nx - ux * nz, tz = ux * ny - uy * nx;
  const tl = Math.hypot(tx, ty, tz); tx /= tl; ty /= tl; tz /= tl;
  const bx2 = uy * tz - uz * ty, by2 = uz * tx - ux * tz, bz2 = ux * ty - uy * tx;
  const base = list.positions.length / 3;
  for (let s = 0; s < sides; s += 1) {
    const a = (s / sides) * Math.PI * 2;
    const ox = (tx * Math.cos(a) + bx2 * Math.sin(a)) * radius;
    const oy = (ty * Math.cos(a) + by2 * Math.sin(a)) * radius;
    const oz = (tz * Math.cos(a) + bz2 * Math.sin(a)) * radius;
    list.positions.push(ax + ox, ay + oy, az + oz, bx + ox, by + oy, bz + oz);
    list.uvs.push(s / sides, 0, s / sides, 1);
  }
  for (let s = 0; s < sides; s += 1) {
    const a0 = base + s * 2, a1 = base + ((s + 1) % sides) * 2;
    list.indices.push(a0, a1, a1 + 1, a0, a1 + 1, a0 + 1);
  }
}

const canvasUV = (x, z, y) => {
  const a = Math.atan2(z, x);
  return [((a + Math.PI) / (2 * Math.PI)) * 4, (y / HEIGHT) * 2];
};

// flap: hinged on the door edge, swung outward so the opening reads as open
const flaps = { positions: [], indices: [], uvs: [] };
for (const side of [-1, 1]) {
  const hingeX = side * DOOR_W / 2;
  const rAt = (y) => R * (1 - y / HEIGHT);
  const zAt = (y) => Math.sqrt(Math.max(rAt(y) ** 2 - hingeX ** 2, 0.01)) * 0.98;
  const swing = side * 0.5;              // radians, swung outward
  const p0 = [hingeX, 0, zAt(0)];
  const p1 = [hingeX + Math.sin(swing) * DOOR_W * 0.85, 0, zAt(0) + Math.cos(swing) * DOOR_W * 0.55];
  const p2 = [hingeX + Math.sin(swing) * DOOR_W * 0.85, DOOR_H * 0.95, zAt(DOOR_H) + Math.cos(swing) * DOOR_W * 0.55];
  const p3 = [hingeX, DOOR_H, zAt(DOOR_H)];
  pushQuad(flaps, p0, p1, p2, p3, [...canvasUV(p0[0], p0[2], p0[1]), ...canvasUV(p1[0], p1[2], p1[1]), ...canvasUV(p2[0], p2[2], p2[1]), ...canvasUV(p3[0], p3[2], p3[1])]);
}

// 2. apex: a small disc closes the hole, then the ridge pole comes through it
const cap = { positions: [], indices: [], uvs: [] };
{
  const segs = 10, capR = R * 0.06, cy = HEIGHT * 0.985;
  const base = 0;
  cap.positions.push(0, HEIGHT, 0);
  cap.uvs.push(0.5, 1);
  for (let s = 0; s <= segs; s += 1) {
    const a = (s / segs) * Math.PI * 2;
    cap.positions.push(Math.cos(a) * capR, cy, Math.sin(a) * capR);
    cap.uvs.push(0.5 + Math.cos(a) * 0.05, 0.98);
  }
  for (let s = 0; s < segs; s += 1) cap.indices.push(base, base + 1 + s, base + 2 + s);
}

// 4. eight guy ropes and their pegs
const wood = { positions: [], indices: [], uvs: [] };
const rope = { positions: [], indices: [], uvs: [] };
const PEG_R = R + 1.5;          // the parent asked for pegs 1.5-2 m out from the base
const ATTACH_Y = HEIGHT * 0.72; // about 45 degrees down to the peg
for (let i = 0; i < 8; i += 1) {
  const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
  const rAt = R * (1 - ATTACH_Y / HEIGHT) + R * 0.06;
  const from = [Math.cos(a) * rAt, ATTACH_Y, Math.sin(a) * rAt];
  const to = [Math.cos(a) * PEG_R, 0.02, Math.sin(a) * PEG_R];
  addTube(rope, from, to, 0.017, 4);
  addTube(wood, [Math.cos(a) * PEG_R, -0.12, Math.sin(a) * PEG_R], [Math.cos(a) * (PEG_R - 0.07), 0.18, Math.sin(a) * (PEG_R - 0.07)], 0.026, 5);
}
addTube(wood, [0, HEIGHT - 0.30, 0], [0, HEIGHT + 0.35, 0], 0.023, 6);

// --- write it back ----------------------------------------------------------
const set = new Set(I);
const newPos = new Float32Array(I.length * 3);
const newUV = U ? new Float32Array(I.length * 2) : null;
for (let k = 0; k < I.length; k += 1) {
  const v = I[k];
  newPos[k * 3] = P[v * 3]; newPos[k * 3 + 1] = P[v * 3 + 1]; newPos[k * 3 + 2] = P[v * 3 + 2];
  if (newUV) { newUV[k * 2] = U[v * 2]; newUV[k * 2 + 1] = U[v * 2 + 1]; }
}
prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(newPos).setBuffer(buffer));
if (newUV) prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(newUV).setBuffer(buffer));
prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(newPos.length / 3).map((_, k) => k)).setBuffer(buffer));
const nrm = prim.getAttribute('NORMAL');
if (nrm) prim.setAttribute('NORMAL', null);

const canvasMat = root.listMaterials()[0];
function addPart(list, material) {
  if (!list.indices.length) return;
  const p = doc.createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(list.positions)).setBuffer(buffer))
    .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(list.uvs)).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(list.indices)).setBuffer(buffer))
    .setMaterial(material);
  mesh.addPrimitive(p);
}
const woodMat = doc.createMaterial('mat.wood.pole').setBaseColorFactor([0.30, 0.20, 0.12, 1]).setRoughnessFactor(0.85).setMetallicFactor(0).setDoubleSided(false);
const ropeMat = doc.createMaterial('mat.rope.hemp').setBaseColorFactor([0.60, 0.53, 0.40, 1]).setRoughnessFactor(0.95).setMetallicFactor(0).setDoubleSided(false);
addPart(flaps, canvasMat);
addPart(cap, canvasMat);
addPart(wood, woodMat);
addPart(rope, ropeMat);

await doc.transform(prune());
await io.write(outPath, doc);

let tris = 0;
for (const p of mesh.listPrimitives()) tris += (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3;
let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity, mnz = Infinity, mxz = -Infinity;
for (const p of mesh.listPrimitives()) {
  const a = p.getAttribute('POSITION').getArray();
  for (let i = 0; i < a.length; i += 3) {
    mnx = Math.min(mnx, a[i]); mxx = Math.max(mxx, a[i]);
    mny = Math.min(mny, a[i + 1]); mxy = Math.max(mxy, a[i + 1]);
    mnz = Math.min(mnz, a[i + 2]); mxz = Math.max(mxz, a[i + 2]);
  }
}
console.log(`${outPath}: ${Math.round(tris)} tris (budget ${BUDGET}), hem ${hemCount} verts, door cut ${cut} tris, ` +
  `${(mxx - mnx).toFixed(2)} x ${(mxy - mny).toFixed(2)} x ${(mxz - mnz).toFixed(2)} m, ${root.listMaterials().length} materials`);
