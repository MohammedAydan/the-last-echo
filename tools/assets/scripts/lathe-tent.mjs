// Build a bell tent whose profile comes from the scan and whose surface is clean
// geometry: a lathe around the scan's silhouette, with a door, flaps, ridge pole
// and guy ropes. The scan's own lumps and torn hem cannot survive a decimation,
// so they are measured rather than kept.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import sharp from 'sharp';
import { Document } from '@gltf-transform/core';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [srcPath, outPath, diameterArg, heightArg] = process.argv.slice(2);
const D = Number(diameterArg || 3.0);
const H = Number(heightArg || 2.6);
const R = D / 2;

const src = await io.read(srcPath);
const srcPrim = src.getRoot().listMeshes()[0].listPrimitives()[0];
const mat = srcPrim.getMaterial();
const SP = srcPrim.getAttribute('POSITION').getArray();
let maxR0 = 0, maxY0 = -Infinity, minY0 = Infinity;
for (let i = 0; i < SP.length; i += 3) {
  maxR0 = Math.max(maxR0, Math.hypot(SP[i], SP[i + 2]));
  maxY0 = Math.max(maxY0, SP[i + 1]); minY0 = Math.min(minY0, SP[i + 1]);
}
// silhouette: the widest radius found in each height band
const BANDS = 14;
const prof = new Array(BANDS).fill(0);
for (let i = 0; i < SP.length; i += 3) {
  const y = (SP[i + 1] - minY0) / (maxY0 - minY0);
  const b = Math.min(BANDS - 1, Math.floor(y * BANDS));
  prof[b] = Math.max(prof[b], Math.hypot(SP[i], SP[i + 2]));
}
const widest = Math.max(...prof) || maxR0;
for (let b = 0; b < BANDS; b += 1) prof[b] /= widest;          // 0..1, the wall reaches the full radius
for (let b = 1; b < BANDS; b += 1) prof[b] = Math.min(prof[b], prof[b - 1]);  // monotone
// A bell tent is vertical walls up to about a third of its height, then a
// straight cone to the apex. The scan's shoulder is rounded, so the cone is
// straightened above the wall line or the tent reads as a mushroom.
{
  const yWall = 0.42;
  const rWall = prof[Math.floor(yWall * (BANDS - 1))];
  for (let b = 0; b < BANDS; b += 1) {
    const y01 = b / (BANDS - 1);
    if (y01 > yWall) prof[b] = rWall * (1 - (y01 - yWall) / (1 - yWall));
  }
}
const radiusAt = (y01) => {
  const t = Math.min(0.999, Math.max(0, y01)) * BANDS;
  const b = Math.floor(t), f = t - b;
  const r = prof[b] * (1 - f) + (prof[Math.min(BANDS - 1, b + 1)]) * f;
  return r * R;
};

// --- the lathe ---------------------------------------------------------------
const SEG = 24, RINGS = 12;
const DOOR_W = 0.8, DOOR_H = 1.65;
const pos = [], uv = [], idx = [];
const P = (x, y, z) => { pos.push(x, y, z); };
const UVp = (x, z, y) => { uv.push(((Math.atan2(z, x) + Math.PI) / (2 * Math.PI)) * 8, (y / H) * 5); };
const ringStart = [];
for (let r = 0; r <= RINGS; r += 1) {
  const y = (r / RINGS) * H * 0.99;
  const rad = Math.max(radiusAt(r / RINGS) * 1.0, 0.02);
  ringStart.push(pos.length / 3);
  for (let s = 0; s < SEG; s += 1) {
    const a = (s / SEG) * Math.PI * 2;
    const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
    P(x, y, z); UVp(x, z, y);
  }
}
for (let r = 0; r < RINGS; r += 1) {
  for (let s = 0; s < SEG; s += 1) {
    const s2 = (s + 1) % SEG;
    const a0 = ringStart[r] + s, a1 = ringStart[r] + s2;
    const b0 = ringStart[r + 1] + s, b1 = ringStart[r + 1] + s2;
    // door: skip the wall in front (+z) below DOOR_H
    const ang = ((s + 0.5) / SEG) * Math.PI * 2;
    const yMid = ((r + 0.5) / RINGS) * H;
    const zMid = Math.sin(ang) * radiusAt((r + 0.5) / RINGS);
    const xMid = Math.cos(ang) * radiusAt((r + 0.5) / RINGS);
    const inDoor = zMid > 0 && Math.abs(xMid) < DOOR_W / 2 && yMid < DOOR_H;
    if (inDoor) continue;
    idx.push(a0, b0, b1, a0, b1, a1);
  }
}
// apex
const apex = pos.length / 3;
P(0, H, 0); uv.push(0.5, 1);
const topRing = ringStart[RINGS];
for (let s = 0; s < SEG; s += 1) idx.push(topRing + s, apex, topRing + (s + 1) % SEG);

const body = { pos, uv, idx };

// --- dressings ---------------------------------------------------------------
function tube(list, from, to, radius, sides = 5) {
  const [ax, ay, az] = from, [bx, by, bz] = to;
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const len = Math.hypot(dx, dy, dz) || 1e-6;
  const ux = dx / len, uy = dy / len, uz = dz / len;
  let nx = 0, ny = 0, nz = 1;
  if (Math.abs(uz) > 0.9) { nx = 1; nz = 0; }
  let tx = uy * nz - uz * ny, ty = uz * nx - ux * nz, tz = ux * ny - uy * nx;
  const tl = Math.hypot(tx, ty, tz); tx /= tl; ty /= tl; tz /= tl;
  const bx2 = uy * tz - uz * ty, by2 = uz * tx - ux * tz, bz2 = ux * ty - uy * tx;
  const base = list.pos.length / 3;
  for (let s = 0; s < sides; s += 1) {
    const a = (s / sides) * Math.PI * 2;
    const ox = (tx * Math.cos(a) + bx2 * Math.sin(a)) * radius;
    const oy = (ty * Math.cos(a) + by2 * Math.sin(a)) * radius;
    const oz = (tz * Math.cos(a) + bz2 * Math.sin(a)) * radius;
    list.pos.push(ax + ox, ay + oy, az + oz, bx + ox, by + oy, bz + oz);
    list.uv.push(s / sides, 0, s / sides, 1);
  }
  for (let s = 0; s < sides; s += 1) {
    const a0 = base + s * 2, a1 = base + ((s + 1) % sides) * 2;
    list.idx.push(a0, a1, a1 + 1, a0, a1 + 1, a0 + 1);
  }
}
function quad(list, p0, p1, p2, p3) {
  const b = list.pos.length / 3;
  for (const p of [p0, p1, p2, p3]) { list.pos.push(...p); list.uv.push(((Math.atan2(p[2], p[0]) + Math.PI) / (2 * Math.PI)) * 4, (p[1] / H) * 2); }
  list.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
}

const flaps = { pos: [], uv: [], idx: [] };
const rAt = (y) => radiusAt(Math.min(0.99, y / H));
for (const side of [-1, 1]) {
  const hx = side * DOOR_W / 2;
  const zAt = (y) => Math.sqrt(Math.max(rAt(y) ** 2 - hx ** 2, 0.01));
  const swing = side * 0.30;
  const outX = Math.sin(swing) * DOOR_W * 0.9, outZ = Math.cos(swing) * DOOR_W * 0.45;
  quad(flaps, [hx, 0, zAt(0)], [hx + outX, 0.02, zAt(0) + outZ], [hx + outX, DOOR_H * 0.95, zAt(DOOR_H) + outZ], [hx, DOOR_H, zAt(DOOR_H)]);
}
const floor = { pos: [], uv: [], idx: [] };
{
  const segs = 20, cy = 0.02;
  floor.pos.push(0, cy, 0); floor.uv.push(0.5, 0.5);
  for (let s = 0; s <= segs; s += 1) {
    const a = (s / segs) * Math.PI * 2;
    floor.pos.push(Math.cos(a) * R * 0.98, cy, Math.sin(a) * R * 0.98);
    floor.uv.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
  }
  for (let s = 0; s < segs; s += 1) floor.idx.push(0, 1 + s, 2 + s);
}
const wood = { pos: [], uv: [], idx: [] };
const rope = { pos: [], uv: [], idx: [] };
const PEG_R = R + 1.5;
const ATTACH_Y = H * 0.72;
for (let i = 0; i < 8; i += 1) {
  const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
  const rr = rAt(ATTACH_Y) * 0.99;
  tube(rope, [Math.cos(a) * rr, ATTACH_Y, Math.sin(a) * rr], [Math.cos(a) * PEG_R, 0.02, Math.sin(a) * PEG_R], 0.017, 4);
  tube(wood, [Math.cos(a) * PEG_R, -0.12, Math.sin(a) * PEG_R], [Math.cos(a) * (PEG_R - 0.07), 0.18, Math.sin(a) * (PEG_R - 0.07)], 0.026, 5);
}
tube(wood, [0, H - 0.35, 0], [0, H + 0.40, 0], 0.032, 6);

// --- assemble ----------------------------------------------------------------
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene();
const mesh = doc.createMesh('tent_bell');
const canvasMat = doc.createMaterial('mat.fabric.canvas_01')
  .setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(0.95).setMetallicFactor(0).setDoubleSided(true);
if (mat.getBaseColorTexture()) {
  // a 3 m tent repeats the weave 8 times around and 5 up, so 512 px a tile is
  // already about 680 px per metre: enough, and a tenth of the bytes
  const img = await sharp(Buffer.from(mat.getBaseColorTexture().getImage()))
    .resize(512, 512, { fit: 'fill' }).jpeg({ quality: 82 }).toBuffer();
  const t = doc.createTexture('canvas').setMimeType('image/jpeg').setImage(new Uint8Array(img));
  canvasMat.setBaseColorTexture(t);
}
const woodMat = doc.createMaterial('mat.wood.pole').setBaseColorFactor([0.30, 0.20, 0.12, 1]).setRoughnessFactor(0.85).setMetallicFactor(0);
const ropeMat = doc.createMaterial('mat.rope.hemp').setBaseColorFactor([0.60, 0.53, 0.40, 1]).setRoughnessFactor(0.95).setMetallicFactor(0);
function part(list, material) {
  const p = doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(list.pos)).setBuffer(buffer))
    .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(list.uv)).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(list.idx)).setBuffer(buffer));
  mesh.addPrimitive(p);
  return list.idx.length / 3;
}
let tris = 0;
tris += part({ pos: body.pos, uv: body.uv, idx: body.idx }, canvasMat);
tris += part(flaps, canvasMat);
tris += part(floor, canvasMat);
tris += part(wood, woodMat);
tris += part(rope, ropeMat);
scene.addChild(doc.createNode('tent_bell').setMesh(mesh));
doc.getRoot().setDefaultScene(scene);
await doc.transform(prune());
await io.write(outPath, doc);

const xs = body.pos.filter((_, i) => i % 3 !== 1), zs = body.pos.filter((_, i) => i % 3 === 2);
console.log(`${outPath}: ${Math.round(tris)} tris, body ${D.toFixed(2)} x ${H.toFixed(2)} m, dressed footprint ${(PEG_R * 2).toFixed(2)} m, profile ${prof.map((v) => v.toFixed(2)).join(',')}`);
