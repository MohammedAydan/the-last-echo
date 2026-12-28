// A safari ridge tent, built from measurements because its scan is not usable:
// eleven meshes each covering the whole model, holes where the capture is
// missing, and an atlas that scrambles at any game budget.
//
// The shape is an A-frame: a ridge along X, short vertical walls, two roof
// planes and two gables. The cloth is not a flat sheet: every panel is a grid
// displaced along its own normal, so it sags between the ridge and the eave and
// wrinkles where the guys pull on it.
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import sharp from 'sharp';

const [outPath, lenArg, widArg, wallArg, ridgeArg] = process.argv.slice(2);
const L = Number(lenArg || 4.8);      // ridge direction
const W = Number(widArg || 3.2);
const WALL_H = Number(wallArg || 1.7);
const RIDGE_H = Number(ridgeArg || 2.8);
const EAVE_OVER = 0.18;               // the roof lip past the wall
const DOOR_W = 0.9, DOOR_H = 1.65;

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const matDoc = await io.read('assets/runtime/materials/fabric_canvas.glb');
const srcMat = matDoc.getRoot().listMaterials()[0];
const texImage = await sharp(Buffer.from(srcMat.getBaseColorTexture().getImage()))
  .resize(512, 512, { fit: 'fill' }).jpeg({ quality: 82 }).toBuffer();

const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene();
const mesh = doc.createMesh('tent_safari');

const canvasTex = doc.createTexture('canvas').setMimeType('image/jpeg').setImage(new Uint8Array(texImage));
const canvasMat = doc.createMaterial('mat.fabric.canvas_01')
  .setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(0.95).setMetallicFactor(0).setDoubleSided(true)
  .setBaseColorTexture(canvasTex);
const liningMat = doc.createMaterial('mat.fabric.canvas_lining')
  .setBaseColorFactor([0.58, 0.52, 0.43, 1]).setRoughnessFactor(0.98).setMetallicFactor(0).setDoubleSided(true)
  .setEmissiveFactor([0.24, 0.21, 0.17])
  .setBaseColorTexture(doc.createTexture('canvas_lining').setMimeType('image/jpeg').setImage(new Uint8Array(texImage)));
const woodMat = doc.createMaterial('mat.wood.pole').setBaseColorFactor([0.30, 0.20, 0.12, 1]).setRoughnessFactor(0.85).setMetallicFactor(0);
const ropeMat = doc.createMaterial('mat.rope.hemp').setBaseColorFactor([0.34, 0.35, 0.37, 1]).setRoughnessFactor(0.95).setMetallicFactor(0);

// --- a cloth panel: a grid displaced along its own normal ---------------------
function sheet({ nu, nv, at, normal, sag = 0, wrinkle = 0, uvScale = 1, skip = null }) {
  const out = { pos: [], uv: [], idx: [] };
  const P = [];
  for (let j = 0; j <= nv; j += 1) {
    const row = [];
    for (let i = 0; i <= nu; i += 1) {
      const u = i / nu, v = j / nv;
      const p = at(u, v);
      const n = normal(u, v);
      // sag: the cloth drops between its supports, deepest in the middle of a
      // panel; wrinkle: the pull lines running back from the ridge and the guys
      const drop = sag * Math.sin(Math.PI * v) * Math.sin(Math.PI * u)
        + wrinkle * Math.sin(6.3 * u + 1.1 * v) * Math.sin(4.7 * v) * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
      row.push([p[0] + n[0] * drop, p[1] + n[1] * drop, p[2] + n[2] * drop]);
    }
    P.push(row);
  }
  for (let j = 0; j <= nv; j += 1) {
    for (let i = 0; i <= nu; i += 1) {
      const p = P[j][i];
      out.pos.push(p[0], p[1], p[2]);
      out.uv.push((i / nu) * L * uvScale / 1.0, (j / nv) * uvScale);
    }
  }
  const at2 = (j, i) => j * (nu + 1) + i;
  for (let j = 0; j < nv; j += 1) {
    for (let i = 0; i < nu; i += 1) {
      if (skip && skip((i + 0.5) / nu, (j + 0.5) / nv)) continue;
      out.idx.push(at2(j, i), at2(j + 1, i), at2(j + 1, i + 1), at2(j, i), at2(j + 1, i + 1), at2(j, i + 1));
    }
  }
  return out;
}

const merge = (...parts) => {
  const out = { pos: [], uv: [], idx: [] };
  for (const p of parts) {
    const b = out.pos.length / 3;
    out.pos.push(...p.pos); out.uv.push(...p.uv);
    for (const i of p.idx) out.idx.push(i + b);
  }
  return out;
};

// roof planes: from the eave (with its overhang) up to the ridge
const roofSlope = Math.atan2(W / 2, RIDGE_H - WALL_H);
const roofNormal = (side) => [0, Math.cos(roofSlope) * 0, 0].map((_, k) =>
  k === 1 ? Math.cos(roofSlope) : k === 2 ? side * Math.sin(roofSlope) : 0);
const roof = (side) => sheet({
  nu: 26, nv: 12,
  at: (u, v) => {
    const x = -L / 2 + u * L;
    const z = side * (W / 2 + EAVE_OVER) * (1 - v);
    const y = WALL_H - (EAVE_OVER * Math.tan(roofSlope)) + v * (RIDGE_H - WALL_H + EAVE_OVER * Math.tan(roofSlope));
    return [x, y, z];
  },
  normal: () => roofNormal(side),
  sag: 0.18, wrinkle: 0.04, uvScale: 1.0,
});

// walls: vertical, sagging between the corner posts
const wall = (side) => sheet({
  nu: 20, nv: 6,
  at: (u, v) => [-L / 2 + u * L, v * WALL_H, side * W / 2],
  normal: () => [0, 0, side],
  sag: 0.075, wrinkle: 0.022, uvScale: 1.0,
});

// gables: a triangle from the wall top to the ridge, with a door in the front
const gable = (side, withDoor) => sheet({
  nu: 12, nv: 10,
  at: (u, v) => {
    const z = -W / 2 + u * W;
    const top = WALL_H + (RIDGE_H - WALL_H) * (1 - Math.abs(z) / (W / 2));
    return [side * L / 2, v * top, z];
  },
  normal: () => [side, 0, 0],
  sag: 0.045, wrinkle: 0.015, uvScale: 1.0,
  skip: withDoor ? (u, v) => Math.abs(-W / 2 + u * W) < DOOR_W / 2 && v * WALL_H < DOOR_H : null,
});

// an inner shell 0.25 m inside the canvas, so every view through the door or a
// seam lands on cloth rather than on the inside of the far wall in shadow
const IN = 0.25;
const liningRoof = (side) => sheet({
  nu: 18, nv: 8,
  at: (u, v) => {
    const x = -L / 2 + IN + u * (L - 2 * IN);
    const z = side * (W / 2 - IN) * (1 - v);
    const y = WALL_H + v * (RIDGE_H - WALL_H - IN * 0.5);
    return [x, y, z];
  },
  normal: () => roofNormal(-side), sag: 0.02, wrinkle: 0.01, uvScale: 1.0,
});
const liningWall = (side) => sheet({
  nu: 12, nv: 4,
  at: (u, v) => [-L / 2 + IN + u * (L - 2 * IN), v * WALL_H, side * (W / 2 - IN)],
  normal: () => [0, 0, -side], sag: 0.01, wrinkle: 0.005, uvScale: 1.0,
});
const liningGable = (side) => sheet({
  nu: 8, nv: 8,
  at: (u, v) => {
    const z = -W / 2 + IN + u * (W - 2 * IN);
    const top = WALL_H + (RIDGE_H - WALL_H - IN * 0.5) * (1 - Math.abs(z) / (W / 2 - IN));
    return [side * (L / 2 - IN), v * top, z];
  },
  normal: () => [-side, 0, 0], sag: 0.01, wrinkle: 0.005, uvScale: 1.0,
});
const lining = () => merge(
  liningRoof(-1), liningRoof(1), liningWall(-1), liningWall(1),
  liningGable(-1), liningGable(1),
  // a floor, so looking in does not show the ground plane through the tent
  sheet({ nu: 6, nv: 6, at: (u, v) => [-L / 2 + IN + u * (L - 2 * IN), 0.02, -W / 2 + IN + v * (W - 2 * IN)], normal: () => [0, 1, 0], sag: 0, wrinkle: 0, uvScale: 1.0 }),
);

// the door flap: tied back, so it hangs in a curve from the top corner
function doorFlap() {
  const out = { pos: [], uv: [], idx: [] };
  const NU = 4, NV = 5, z0 = DOOR_W / 2;
  const P = [];
  for (let j = 0; j <= NV; j += 1) {
    const row = [];
    for (let i = 0; i <= NU; i += 1) {
      const t = j / NV, s = i / NU;
      const swing = 0.55 * t * t;
      row.push([L / 2 + 0.02 + swing * 0.25 * s, DOOR_H * (1 - t), z0 - s * 0.62 - swing * 0.35 * s]);
    }
    P.push(row);
  }
  for (let j = 0; j <= NV; j += 1) for (let i = 0; i <= NU; i += 1) {
    out.pos.push(...P[j][i]); out.uv.push((i / NU) * 0.7, (1 - j / NV) * 1.1);
  }
  const at2 = (j, i) => j * (NU + 1) + i;
  for (let j = 0; j < NV; j += 1) for (let i = 0; i < NU; i += 1) {
    out.idx.push(at2(j, i), at2(j + 1, i), at2(j + 1, i + 1), at2(j, i), at2(j + 1, i + 1), at2(j, i + 1));
  }
  return out;
}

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

const wood = { pos: [], uv: [], idx: [] };
const rope = { pos: [], uv: [], idx: [] };
// ridge pole and four corner posts
tube(wood, [-L / 2 - 0.15, RIDGE_H, 0], [L / 2 + 0.15, RIDGE_H, 0], 0.035, 6);
for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
  tube(wood, [sx * L / 2, 0, sz * W / 2], [sx * L / 2, WALL_H, sz * W / 2], 0.028, 5);
}
// guys: from the ridge ends and the eave corners out to pegs
const PEG = 1.6;
const guys = [];
for (const sx of [-1, 1]) {
  guys.push([[sx * (L / 2 + 0.12), RIDGE_H, 0], [sx * (L / 2 + PEG), 0.02, 0]]);
  for (const sz of [-1, 1]) guys.push([[sx * L / 2, WALL_H, sz * (W / 2 + EAVE_OVER)], [sx * (L / 2 + 0.9), 0.02, sz * (W / 2 + PEG)]]);
}
for (const [a, b] of guys) {
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 0.07, (a[2] + b[2]) / 2];
  tube(rope, a, mid, 0.018, 4);
  tube(rope, mid, b, 0.018, 4);
  tube(wood, [b[0], -0.12, b[2]], [b[0] * 0.985, 0.17, b[2] * 0.985], 0.024, 5);
}

function part(list, material) {
  const p = doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(list.pos)).setBuffer(buffer))
    .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(list.uv)).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(list.idx)).setBuffer(buffer));
  mesh.addPrimitive(p);
  return list.idx.length / 3;
}

let tris = 0;
tris += part(merge(roof(-1), roof(1), wall(-1), wall(1), gable(-1, false), gable(1, true)), canvasMat);
tris += part(lining(), liningMat);
tris += part(doorFlap(), canvasMat);
tris += part(wood, woodMat);
tris += part(rope, ropeMat);

scene.addChild(doc.createNode('tent_safari').setMesh(mesh));
doc.getRoot().setDefaultScene(scene);
await doc.transform(prune());
await io.write(outPath, doc);
console.log(`${outPath}: ${Math.round(tris)} tris, ${L} x ${W} m, wall ${WALL_H} m, ridge ${RIDGE_H} m`);
