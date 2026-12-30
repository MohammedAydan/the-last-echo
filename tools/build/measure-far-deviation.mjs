/**
 * How far a shipped far variant is from its near mesh, in metres.
 *
 * The switch distance comes from the silhouette law, `distance = 667 x
 * deviation` for a one-pixel budget, so the number that law needs is this one:
 * the geometric distance between the near mesh and the variant drawn at
 * distance. Measured both ways, so a variant that has collapsed a feature is
 * caught as well as one that has moved a surface.
 *
 * Deliberately dependency free: it decodes the POSITION accessors straight out
 * of the GLB's binary chunk rather than pulling a glTF library into the build.
 * The metric is vertex to nearest triangle, which bounds the silhouette error
 * from above: a silhouette can only deviate where the surface does.
 *
 * Run: node tools/build/measure-far-deviation.mjs
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");

const readGlb = (path) => {
  const bytes = readFileSync(resolve(root, path));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error(`${path} is not a GLB`);
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset + 8 <= bytes.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body));
    if (type === 0x004e4942) bin = body;
    offset += 8 + length;
  }
  return { json, bin };
};

const positions = (path) => {
  const { json, bin } = readGlb(path);
  const points = [];
  const triangles = [];
  for (const mesh of json.meshes ?? []) {
    for (const primitive of mesh.primitives) {
      const accessor = json.accessors[primitive.attributes.POSITION];
      const bufferView = json.bufferViews[accessor.bufferView];
      const stride = bufferView.byteStride ?? 12;
      const base = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
      const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
      const at = (index) => {
        const start = base + index * stride;
        return [view.getFloat32(start, true), view.getFloat32(start + 4, true), view.getFloat32(start + 8, true)];
      };
      for (let index = 0; index < accessor.count; index += 1) points.push(at(index));
      const indices = primitive.indices === undefined ? null : json.accessors[primitive.indices];
      const count = indices === null ? accessor.count : indices.count;
      const indexView = indices === null ? null : json.bufferViews[indices.bufferView];
      const indexBase = indices === null ? 0 : (indexView.byteOffset ?? 0) + (indices.byteOffset ?? 0);
      const componentSize = indices === null ? 0 : indices.componentType === 5125 ? 4 : 2;
      const indexAt = (position) => {
        if (indices === null) return position;
        const start = indexBase + position * componentSize;
        return componentSize === 4 ? view.getUint32(start, true) : view.getUint16(start, true);
      };
      for (let triangle = 0; triangle * 3 + 2 < count; triangle += 1) {
        triangles.push([at(indexAt(triangle * 3)), at(indexAt(triangle * 3 + 1)), at(indexAt(triangle * 3 + 2))]);
      }
    }
  }
  return { points, triangles };
};

const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
const clamp01 = (v) => Math.max(0, Math.min(1, v));

const pointToTriangle = (p, [a, b, c]) => {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return Math.hypot(...sub(p, a));
  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return Math.hypot(...sub(p, b));
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return Math.hypot(...sub(p, [a[0] + v * ab[0], a[1] + v * ab[1], a[2] + v * ab[2]]));
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return Math.hypot(...sub(p, c));
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return Math.hypot(...sub(p, [a[0] + w * ac[0], a[1] + w * ac[1], a[2] + w * ac[2]]));
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return Math.hypot(...sub(p, [b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])]));
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return Math.hypot(...sub(p, [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]));
};

const percentile = (values, fraction) => {
  const sorted = [...values].sort((x, y) => x - y);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
};

const measure = (nearPath, farPath) => {
  const near = positions(nearPath);
  const far = positions(farPath);
  const nearToFar = near.points.map((p) => Math.min(...far.triangles.map((t) => pointToTriangle(p, t))));
  const farToNear = far.points.map((p) => Math.min(...near.triangles.map((t) => pointToTriangle(p, t))));
  const all = [...nearToFar, ...farToNear];
  const max = Math.max(...all);
  const p99 = percentile(all, 0.99);
  console.log(
    `${farPath}\n  triangles ${near.triangles.length} -> ${far.triangles.length}\n` +
      `  deviation: max ${max.toFixed(4)} m, p99 ${p99.toFixed(4)} m, median ${percentile(all, 0.5).toFixed(4)} m\n` +
      `  switch at 1 px: ${(667 * max).toFixed(1)} m on max, ${(667 * p99).toFixed(1)} m on p99`,
  );
};

measure("assets/runtime/props/sandbag_01.glb", "assets/runtime/lod/sandbag_01_l1.glb");
measure("assets/runtime/props/sandbag_01.glb", "assets/runtime/lod/sandbag_01_l2.glb");
