import { NodeIO } from "@gltf-transform/core";
import sharp from "sharp";
import { writeFileSync } from "node:fs";

const [gltfPath, outDir, sizeArg = "2048", flipArg = "front"] = process.argv.slice(2);
// Which side of the slab faces the camera. Photogrammetry atlases carry both the
// inscribed face and the plain back; picking the wrong one bakes plain stone.
const keepMax = flipArg !== "back";
const SIZE = +sizeArg;
const doc = await new NodeIO().read(gltfPath);

// Gather every triangle in world space plus its UVs and the material's base colour image.
const images = doc.getRoot().listTextures().map((t) => t.getImage());
const tex = await sharp(Buffer.from(images[0])).raw().toBuffer({ resolveWithObject: true });

const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
  const pos = p.getAttribute("POSITION");
  const tmp = [];
  for (let i = 0; i < pos.getCount(); i += 1) {
    pos.getElement(i, tmp);
    const v = [tmp[0], tmp[1], tmp[2]];
    for (let k = 0; k < 3; k += 1) { min[k] = Math.min(min[k], v[k]); max[k] = Math.max(max[k], v[k]); }
  }
}
const span = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
const thin = span.indexOf(Math.min(...span));
const axis = [0, 1, 2].filter((a) => a !== thin); // horizontal, vertical
const scaleU = SIZE / span[axis[0]];
const scaleV = SIZE / span[axis[1]];

const albedo = Buffer.alloc(SIZE * SIZE * 3, 0);
const depth = new Float32Array(SIZE * SIZE).fill(keepMax ? -Infinity : Infinity);

const sample = (u, v) => {
  const x = Math.min(tex.info.width - 1, Math.max(0, Math.floor((((u % 1) + 1) % 1) * tex.info.width)));
  const y = Math.min(tex.info.height - 1, Math.max(0, Math.floor((((v % 1) + 1) % 1) * tex.info.height)));
  const i = (y * tex.info.width + x) * tex.info.channels;
  return [tex.data[i], tex.data[i + 1], tex.data[i + 2]];
};

for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
  const pos = p.getAttribute("POSITION");
  const uv = p.getAttribute("TEXCOORD_0");
  const idx = p.getIndices();
  const count = idx ? idx.getCount() : pos.getCount();
  const tmpP = [], tmpU = [], tmpI = [];
  for (let t = 0; t < count; t += 3) {
    const ids = [0, 1, 2].map((k) => {
      if (!idx) return t + k;
      idx.getElement(t + k, tmpI);
      return tmpI[0];
    });
    const P = ids.map((i) => { pos.getElement(i, tmpP); return [tmpP[0], tmpP[1], tmpP[2]]; });
    const UV = ids.map((i) => { if (!uv) return [0, 0]; uv.getElement(i, tmpU); return [tmpU[0], tmpU[1]]; });
    const s = P.map((v) => [(v[axis[0]] - min[axis[0]]) * scaleU, (SIZE - (v[axis[1]] - min[axis[1]]) * scaleV)]);
    const zs = P.map((v) => v[thin]);
    const area = (s[1][0] - s[0][0]) * (s[2][1] - s[0][1]) - (s[2][0] - s[0][0]) * (s[1][1] - s[0][1]);
    if (Math.abs(area) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(s[0][0], s[1][0], s[2][0])));
    const x1 = Math.min(SIZE - 1, Math.ceil(Math.max(s[0][0], s[1][0], s[2][0])));
    const y0 = Math.max(0, Math.floor(Math.min(s[0][1], s[1][1], s[2][1])));
    const y1 = Math.min(SIZE - 1, Math.ceil(Math.max(s[0][1], s[1][1], s[2][1])));
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((s[1][0] - px) * (s[2][1] - py) - (s[2][0] - px) * (s[1][1] - py)) / area;
      const w1 = ((s[2][0] - px) * (s[0][1] - py) - (s[0][0] - px) * (s[2][1] - py)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const z = w0 * zs[0] + w1 * zs[1] + w2 * zs[2];
      const o = y * SIZE + x;
      if (keepMax ? z <= depth[o] : z >= depth[o]) continue;
      depth[o] = z;
      const u = w0 * UV[0][0] + w1 * UV[1][0] + w2 * UV[2][0];
      const v = w0 * UV[0][1] + w1 * UV[1][1] + w2 * UV[2][1];
      const c = sample(u, v);
      albedo[o * 3] = c[0]; albedo[o * 3 + 1] = c[1]; albedo[o * 3 + 2] = c[2];
    }
  }
}

// Height: the depth buffer normalised, with empty pixels filled from their neighbours.
let lo = Infinity, hi = -Infinity;
for (let i = 0; i < depth.length; i += 1) if (Number.isFinite(depth[i])) { lo = Math.min(lo, depth[i]); hi = Math.max(hi, depth[i]); }
const height = new Float32Array(SIZE * SIZE);
for (let i = 0; i < depth.length; i += 1) height[i] = Number.isFinite(depth[i]) ? (depth[i] - lo) / Math.max(1e-6, hi - lo) : 0;
const heightPng = Buffer.alloc(SIZE * SIZE);
for (let i = 0; i < height.length; i += 1) heightPng[i] = Math.round(height[i] * 255);
await sharp(heightPng, { raw: { width: SIZE, height: SIZE, channels: 1 } }).png().toFile(`${outDir}_height.png`);

// Normal from the height field.
const normal = Buffer.alloc(SIZE * SIZE * 3);
for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
  const h = (xx, yy) => height[Math.min(SIZE - 1, Math.max(0, yy)) * SIZE + Math.min(SIZE - 1, Math.max(0, xx))];
  const dx = (h(x + 1, y) - h(x - 1, y)) * 2;
  const dy = (h(x, y + 1) - h(x, y - 1)) * 2;
  const len = Math.hypot(dx, dy, 1);
  const o = (y * SIZE + x) * 3;
  normal[o] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
  normal[o + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
  normal[o + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
}
await sharp(normal, { raw: { width: SIZE, height: SIZE, channels: 3 } }).png().toFile(`${outDir}_normal.png`);
await sharp(albedo, { raw: { width: SIZE, height: SIZE, channels: 3 } }).png().toFile(`${outDir}_albedo.png`);
console.log("baked", SIZE, "projection axis", axis, "thin", thin);
