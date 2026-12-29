/**
 * How far does a tier move the surface?
 *
 * A switch distance is a statement about pixels: a tier may be swapped in when
 * the error it introduces is under about one pixel on screen. That needs the
 * deviation in metres, measured here from the two GLBs rather than assumed.
 *
 * Metric: for every vertex of the base tier, the distance to the nearest
 * triangle of the lighter one. Vertex-to-vertex distance is useless here — a
 * simplifier removes vertices rather than moving them, so every surviving vertex
 * sits exactly on a base vertex and the deviation reads as zero — which is how
 * a first version of this script reported 0 mm for an 80-triangle bag.
 *
 *   tsx tools/assets/src/measure-lod-deviation.ts [assetIdFragment...]
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";

const ROOT = resolve(import.meta.dirname, "../../..");

const readPositions = async (path: string): Promise<Float32Array> => {
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(resolve(ROOT, path));
  const out: number[] = [];
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const array = prim.getAttribute("POSITION")?.getArray();
      if (array === null || array === undefined) continue;
      for (let i = 0; i < array.length; i += 1) out.push(array[i] as number);
    }
  }
  return new Float32Array(out);
};

/** Triangles as a flat xyz stream, indexed or not, from every primitive. */
const readTriangles = async (path: string): Promise<Float32Array> => {
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(resolve(ROOT, path));
  const out: number[] = [];
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const positions = prim.getAttribute("POSITION")?.getArray();
      if (positions === null || positions === undefined) continue;
      const indices = prim.getIndices()?.getArray();
      const at = (i: number, axis: number): number => positions[i * 3 + axis] as number;
      if (indices === null || indices === undefined) {
        for (let i = 0; i + 2 < positions.length / 3; i += 3) {
          for (let k = 0; k < 3; k += 1) out.push(at(i + k, 0), at(i + k, 1), at(i + k, 2));
        }
      } else {
        for (let i = 0; i + 2 < indices.length; i += 3) {
          for (let k = 0; k < 3; k += 1) {
            const v = indices[i + k] as number;
            out.push(at(v, 0), at(v, 1), at(v, 2));
          }
        }
      }
    }
  }
  return new Float32Array(out);
};

const trianglesOf = async (path: string): Promise<number> => {
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(resolve(ROOT, path));
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const indices = prim.getIndices();
      n += (indices ? indices.getCount() : (prim.getAttribute("POSITION")?.getCount() ?? 0)) / 3;
    }
  }
  return Math.round(n);
};

/** Squared distance from a point to a triangle, Ericson, Real-Time Collision Detection. */
const pointTriangleSq = (
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
): number => {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  const dist = (qx: number, qy: number, qz: number): number => (px - qx) ** 2 + (py - qy) ** 2 + (pz - qz) ** 2;
  if (d1 <= 0 && d2 <= 0) return dist(ax, ay, az);
  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return dist(bx, by, bz);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return dist(ax + abx * v, ay + aby * v, az + abz * v);
  }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return dist(cx, cy, cz);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return dist(ax + acx * w, ay + acy * w, az + acz * w);
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return dist(bx + (cx - bx) * w, by + (cy - by) * w, bz + (cz - bz) * w);
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return dist(ax + abx * v + acx * w, ay + aby * v + acy * w, az + abz * v + acz * w);
};

const deviations = (from: Float32Array, to: Float32Array): number[] => {
  // `to` is the lighter tier's vertex stream; its triangles are consecutive
  // triples because the LOD build writes non-indexed primitives.
  const result: number[] = [];
  for (let i = 0; i < from.length; i += 3) {
    const px = from[i] as number, py = from[i + 1] as number, pz = from[i + 2] as number;
    let best = Infinity;
    for (let t = 0; t + 8 < to.length; t += 9) {
      const d = pointTriangleSq(
        px, py, pz,
        to[t] as number, to[t + 1] as number, to[t + 2] as number,
        to[t + 3] as number, to[t + 4] as number, to[t + 5] as number,
        to[t + 6] as number, to[t + 7] as number, to[t + 8] as number,
      );
      if (d < best) best = d;
    }
    result.push(Math.sqrt(best));
  }
  return result;
};

/**
 * The game's own camera: 68 degrees vertical at 1600x900, which is the level's
 * camera and the CI capture device. A narrower field or a taller screen gives
 * more pixels per metre, so the same deviation projects larger and the one-pixel
 * distance moves out; a higher-resolution display only makes the criterion
 * stricter, which is the permissive direction for a switch.
 */
const PIXELS_PER_RADIAN = 900 / (2 * Math.tan(((68 * Math.PI) / 180) / 2));

const onePixelDistance = (deviationM: number): number => {
  if (deviationM <= 0) return 0;
  return Math.round(deviationM * PIXELS_PER_RADIAN * 10) / 10;
};

const main = async (): Promise<void> => {
  const registry = JSON.parse(readFileSync(resolve(ROOT, "assets/manifests/asset-registry.json"), "utf8")) as {
    assets: Array<{ assetId: string; runtimePath: string; lods?: Array<{ level: number; runtimePath: string }> }>;
  };
  const wanted = process.argv.slice(2);
  const rows: unknown[] = [];
  for (const entry of registry.assets) {
    if (wanted.length > 0 && !wanted.some((id) => entry.assetId.includes(id))) continue;
    const tiers = entry.lods ?? [];
    if (tiers.length === 0) continue;
    const base = await readPositions(entry.runtimePath);
    const baseTriangles = await trianglesOf(entry.runtimePath);
    for (const tier of tiers) {
      const light = await readTriangles(tier.runtimePath);
      const distances = deviations(base, light).sort((a, b) => a - b);
      const max = distances.at(-1) ?? 0;
      const p99 = distances[Math.floor(distances.length * 0.99)] ?? max;
      rows.push({
        assetId: entry.assetId,
        level: tier.level,
        baseTriangles,
        tierTriangles: await trianglesOf(tier.runtimePath),
        maxDeviationM: Math.round(max * 10000) / 10000,
        p99DeviationM: Math.round(p99 * 10000) / 10000,
        onePixelDistanceM: onePixelDistance(max),
      });
    }
  }
  console.log(JSON.stringify({ rows }, null, 2));
};

void main();
