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

/** One full turn of the strands, in metres. Must match cord.ts. */
const LAY_METRES = 0.085;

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
  .setBaseColorFactor([0.88, 0.86, 0.82, 1]).setRoughnessFactor(0.95).setMetallicFactor(0).setDoubleSided(true)
  .setBaseColorTexture(canvasTex);
const liningMat = doc.createMaterial('mat.fabric.canvas_lining')
  .setBaseColorFactor([0.40, 0.36, 0.30, 1]).setRoughnessFactor(0.98).setMetallicFactor(0).setDoubleSided(true)
  .setBaseColorTexture(doc.createTexture('canvas_lining').setMimeType('image/jpeg').setImage(new Uint8Array(texImage)));
const woodMat = doc.createMaterial('mat.wood.pole').setBaseColorFactor([0.30, 0.20, 0.12, 1]).setRoughnessFactor(0.85).setMetallicFactor(0);
const ropeMat = doc.createMaterial('mat.rope.hemp').setBaseColorFactor([0.34, 0.35, 0.37, 1]).setRoughnessFactor(0.95).setMetallicFactor(0);

// --- a cloth panel: a grid displaced along its own normal ---------------------
function sheet({ nu, nv, at, normal, sag = 0, wrinkle = 0, uvScale = 1, skip = null, sagPhase = 0 }) {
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
      // The depth varies along the span, so no two bays sag the same amount:
      // uniform sag reads as a moulded shell, not as cloth under tension.
      const drop = sag * (1 + 0.38 * Math.sin(2.2 * u + sagPhase)) * Math.sin(Math.PI * v) * Math.sin(Math.PI * u)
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

// The canvas profile across the ridge: the plane up to the tangent point, then
// the cap's arc. Everything that has to meet the roof uses this, so no seam is
// left open at the gable.
const roofHeightAt = (z) => {
  const abs = Math.abs(z);
  const zT = CAP_R * Math.sin(roofSlope);
  if (abs <= zT) return CAP_YC + Math.sqrt(Math.max(0, CAP_R * CAP_R - abs * abs));
  return CAP_YC + CAP_R * Math.cos(roofSlope) - (abs - zT) * Math.tan(roofSlope);
};

// roof planes: from the eave (with its overhang) up to the ridge
const roofSlope = Math.atan2(W / 2, RIDGE_H - WALL_H);
const roofNormal = (side) => [0, Math.cos(roofSlope) * 0, 0].map((_, k) =>
  k === 1 ? Math.cos(roofSlope) : k === 2 ? side * Math.sin(roofSlope) : 0);
// The ridge is a pole under cloth, not a crease: the roof planes stop at a
// tangent point and a 4.5 cm arc carries the canvas over the top.
const CAP_R = 0.045;
const CAP_YC = RIDGE_H - CAP_R / Math.cos(roofSlope);
const roof = (side) => sheet({
  nu: 26, nv: 12,
  at: (u, v) => {
    const x = -L / 2 + u * L;
    const zE = side * (W / 2 + EAVE_OVER);
    const yE = WALL_H - EAVE_OVER * Math.tan(roofSlope);
    const zT = side * CAP_R * Math.sin(roofSlope);
    const yT = CAP_YC + CAP_R * Math.cos(roofSlope);
    return [x, yE + (yT - yE) * v, zE + (zT - zE) * v];
  },
  normal: () => roofNormal(side),
  sag: 0.2, wrinkle: 0.045, uvScale: 1.0, sagPhase: side > 0 ? 0 : 2.1,
});

// The cap itself: a shallow arc of canvas over the ridge pole, so the silhouette
// at the top is round instead of a knife edge.
const ridgeCap = () => {
  const out = { pos: [], uv: [], idx: [] };
  const NU = 26, NA = 6;
  for (let i = 0; i <= NU; i += 1) {
    const x = -L / 2 + (i / NU) * L;
    for (let a = 0; a <= NA; a += 1) {
      const ang = -roofSlope + (2 * roofSlope * a) / NA;
      const hollow = -0.01 * Math.sin(Math.PI * (a / NA));
      out.pos.push(x, CAP_YC + (CAP_R + hollow) * Math.cos(ang), (CAP_R + hollow) * Math.sin(ang));
      out.uv.push((i / NU) * L, a / NA);
    }
  }
  const at2 = (i, a) => i * (NA + 1) + a;
  for (let i = 0; i < NU; i += 1) for (let a = 0; a < NA; a += 1) {
    out.idx.push(at2(i, a), at2(i + 1, a), at2(i + 1, a + 1), at2(i, a), at2(i + 1, a + 1), at2(i, a + 1));
  }
  return out;
};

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
    const top = roofHeightAt(z);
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
      // The flap covers the whole opening at the top and is pulled back at the
      // bottom, so no slot of dark interior shows at the head of the door.
      const width = 0.9 - 0.55 * t;
      const head = roofHeightAt(z0 - s * 0.9) - 0.02;
      row.push([L / 2 + 0.02 + swing * 0.25 * s, head * (1 - t) + 0.02, z0 - s * width - swing * 0.3 * s]);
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
tris += part(merge(roof(-1), roof(1), ridgeCap(), wall(-1), wall(1), gable(-1, false), gable(1, true)), canvasMat);
tris += part(lining(), liningMat);
tris += part(doorFlap(), canvasMat);
tris += part(wood, woodMat);
tris += part(rope, ropeMat);

scene.addChild(doc.createNode('tent_safari').setMesh(mesh));
doc.getRoot().setDefaultScene(scene);
await doc.transform(prune());
await io.write(outPath, doc);
console.log(`${outPath}: ${Math.round(tris)} tris, ${L} x ${W} m, wall ${WALL_H} m, ridge ${RIDGE_H} m`);
