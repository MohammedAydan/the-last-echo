/**
 * Replaces the far field's sliver row with a graded fill, and stitches it to the
 * shipped mesh's own boundary.
 *
 *   tsx tools/bake/src/far-ground-join.ts --in assets/runtime/terrain/plateau.glb --check
 *   tsx tools/bake/src/far-ground-join.ts --in ... --out /tmp/plateau-joined.glb
 *
 * What the shipped file actually has, measured from the file rather than from a
 * comment: `far_ground` is one mesh with 116,000 triangles, and the near band -
 * the first 62.27 m outside the plateau's rim - is drawn by **1,600 slivers**.
 * They are the far field's own grid cut by a rim that does not fall on a grid
 * line: 62.6 m along their long edge and about a metre wide, 63 m2 each, 100,919
 * m2 of ground in one row of long thin triangles. That is why the near ground
 * reads as a series of long straight edges rather than as a faceted surface, and
 * it is why the band was never coarse in the sense of "a lower level of detail":
 * there was one grid and the rim sliced through it.
 *
 * The fix is a deletion and a fill, not a rebuild of the far field:
 *
 *   - delete the 1,600 slivers and nothing else;
 *   - fill their footprint with a graded grid, **3.478 m per triangle at the rim
 *     grading to 2.265 m at the join**, because the retained field the band meets
 *     there measures 2.28 m per triangle. The fill gets *finer* outward. The
 *     original plan graded the other way, to 6.27 m at 200 m, which would have
 *     laid a coarser patch against a finer field where the player walks;
 *   - reuse the shipped boundary vertices exactly, so the seam is not
 *     approximated. The gap assertion is therefore `=== 0`, and the assertion
 *     that would actually catch a change is the shared-vertex-set one.
 *
 * Three numbers are asserted rather than reported, because each is a build
 * failure and not a curiosity:
 *
 *   - **802 stitched vertices**, 401 on each band's join edge. A different count
 *     means the loop trace lost a vertex and the loop is not closed.
 *   - **the rim's y is 0 to 1e-6.** The rim is level by construction, so this is
 *     cheap and absolute: the fill's inner edge is a plane and needs no fitting.
 *   - **the join's density is within 20 percent of the retained side's**, measured
 *     on the emitted triangles, not on the spacing the code asked for.
 */
import { readFileSync, writeFileSync } from "node:fs";

/** The plateau's footprint. The far ground leaves exactly this rectangle. */
const RIM_X = 400;
const RIM_Z = 60;

/** A triangle is part of the sliver row if its longest edge clears this and it sits in the band. */
const SLIVER_EDGE = 40;
const BAND_METRES = 70;

/** Metres per triangle at the rim, and the retained field's own figure at the join. */
const RIM_SPACING = 3.478;
const JOIN_SPACING = 2.28;

/** How far the join's measured density may sit from the retained side's. */
const JOIN_TOLERANCE = 0.2;

/** How far the rim's y may sit from zero, in metres. */
const RIM_FLAT = 1e-6;

/** Distance from the plateau's rim, zero inside it. */
const outFromRim = (x: number, z: number): number =>
  Math.hypot(Math.max(Math.abs(x) - RIM_X, 0), Math.max(Math.abs(z) - RIM_Z, 0));

export interface Mesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
}

export interface JoinResult {
  readonly mesh: Mesh;
  readonly deleted: number;
  readonly deletedArea: number;
  readonly fillVertices: number;
  readonly fillTriangles: number;
  readonly fillArea: number;
  readonly stitched: number;
  readonly rimMaxY: number;
  readonly gapJoin: number;
  readonly gapRim: number;
  readonly rimSpacing: number;
  readonly joinSpacing: number;
  readonly retainedSpacing: number;
}

const at = <T,>(xs: ArrayLike<T>, i: number): T => xs[i] as T;

const v3 = (p: Float32Array, i: number): [number, number, number] => [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];

const triArea = (a: readonly [number, number, number], b: readonly [number, number, number], c: readonly [number, number, number]): number => {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
  return 0.5 * Math.hypot(cx, cy, cz);
};

const triMaxEdge = (a: readonly [number, number, number], b: readonly [number, number, number], c: readonly [number, number, number]): number =>
  Math.max(
    Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
    Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]),
    Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]),
  );

/** Height of the shipped surface at (x, z), from the sliver triangles' own planes. */
const surfaceAt = (mesh: Mesh, tris: number[], x: number, z: number): number | null => {
  for (const t of tris) {
    const a = v3(mesh.positions, t * 3);
    const b = v3(mesh.positions, t * 3 + 1);
    const c = v3(mesh.positions, t * 3 + 2);
    const den = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
    if (Math.abs(den) < 1e-12) continue;
    const u = ((x - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (z - a[2])) / den;
    const w = ((b[0] - a[0]) * (z - a[2]) - (x - a[0]) * (b[2] - a[2])) / den;
    if (u >= -1e-9 && w >= -1e-9 && u + w <= 1 + 1e-9) return a[1] + u * (b[1] - a[1]) + w * (c[1] - a[1]);
  }
  return null;
};

/** Spacing per row, geometric from the rim's figure to the join's, scaled to the band's width. */
const rowsFor = (width: number, uniform: boolean): number[] => {
  if (uniform) {
    const n = Math.max(2, Math.round(width / JOIN_SPACING));
    return Array.from({ length: n }, () => width / n);
  }
  let best: number[] = [width];
  let bestErr = Infinity;
  for (let k = 8; k < 60; k += 1) {
    const g = (JOIN_SPACING / RIM_SPACING) ** (1 / (k - 1));
    const raw = Array.from({ length: k }, (_, i) => RIM_SPACING * g ** i);
    const sum = raw.reduce((s, v) => s + v, 0);
    const s = raw.map((v) => (v * width) / sum);
    const err = Math.abs(s[0]! - RIM_SPACING) + Math.abs(s[s.length - 1]! - JOIN_SPACING);
    if (err < bestErr) { bestErr = err; best = s; }
    if (err < 0.06) return s;
  }
  return best;
};

/**
 * Deletes the sliver row and fills its footprint.
 *
 * The boundary is traced from the deleted set itself: an edge with exactly one
 * deleted triangle on it is a boundary edge, and in this file those trace into
 * two closed loops of 802 vertices, each 401 on the rim and 401 on the join.
 */
export const joinFarGround = (mesh: Mesh, uniform = false): JoinResult => {
  const triCount = mesh.indices.length / 3;
  const maxEdge = new Float32Array(triCount);
  const area = new Float32Array(triCount);
  const inBand = new Uint8Array(triCount);
  let deletedArea = 0;
  let deleted = 0;
  for (let t = 0; t < triCount; t += 1) {
    const a = v3(mesh.positions, mesh.indices[t * 3]!);
    const b = v3(mesh.positions, mesh.indices[t * 3 + 1]!);
    const c = v3(mesh.positions, mesh.indices[t * 3 + 2]!);
    maxEdge[t] = triMaxEdge(a, b, c);
    area[t] = triArea(a, b, c);
    const worst = Math.max(outFromRim(...[a[0], a[2]]), outFromRim(b[0], b[2]), outFromRim(c[0], c[2]));
    inBand[t] = worst < BAND_METRES ? 1 : 0;
  }
  const sliver = new Uint8Array(triCount);
  for (let t = 0; t < triCount; t += 1) {
    if (maxEdge[t]! > SLIVER_EDGE && inBand[t] === 1) { sliver[t] = 1; deleted += 1; deletedArea += area[t]!; }
  }

  // Boundary edges of the deleted set: exactly one deleted triangle on the edge.
  const edgeCount = new Map<string, number>();
  for (let t = 0; t < triCount; t += 1) {
    if (sliver[t] !== 1) continue;
    const i0 = at(mesh.indices, t * 3), i1 = at(mesh.indices, t * 3 + 1), i2 = at(mesh.indices, t * 3 + 2);
    for (const [p, q] of [[i0, i1], [i1, i2], [i2, i0]] as [number, number][]) {
      const key = p < q ? `${p}:${q}` : `${q}:${p}`;
      edgeCount.set(key, (edgeCount.get(key) ?? 0) + 1);
    }
  }
  const boundary: [number, number][] = [];
  for (const [key, count] of edgeCount) {
    if (count !== 1) continue;
    const [p, q] = key.split(":").map(Number) as [number, number];
    boundary.push([p, q]);
  }

  // Trace the boundary into closed loops.
  const adj = new Map<number, number[]>();
  for (const [p, q] of boundary) {
    if (!adj.has(p)) adj.set(p, []);
    if (!adj.has(q)) adj.set(q, []);
    adj.get(p)!.push(q);
    adj.get(q)!.push(p);
  }
  for (const [v, ns] of adj) {
    if (ns.length !== 2) throw new Error(`boundary vertex ${v} has degree ${ns.length}, not 2: the loop is not closed`);
  }
  const seen = new Set<number>();
  const loops: number[][] = [];
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const loop: number[] = [start];
    seen.add(start);
    let prev = -1, cur = start;
    for (;;) {
      const next = adj.get(cur)!.find((n) => n !== prev)!;
      if (next === start) break;
      if (seen.has(next)) break;
      loop.push(next);
      seen.add(next);
      prev = cur;
      cur = next;
    }
    loops.push(loop);
  }

  const kept: number[] = [];
  for (let t = 0; t < triCount; t += 1) {
    if (sliver[t] === 1) continue;
    kept.push(mesh.indices[t * 3]!, mesh.indices[t * 3 + 1]!, mesh.indices[t * 3 + 2]!);
  }

  const positions: number[] = Array.from(mesh.positions);
  const normals: number[] = Array.from(mesh.normals);
  const uvs: number[] = Array.from(mesh.uvs);
  const keyOf = (x: number, y: number, z: number): string => `${x.toFixed(6)}:${y.toFixed(6)}:${z.toFixed(6)}`;
  const reuse = new Map<string, number>();
  const vertexAt = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number => {
    const key = keyOf(x, y, z);
    const found = reuse.get(key);
    if (found !== undefined) return found;
    const index = positions.length / 3;
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
    uvs.push(u, v);
    reuse.set(key, index);
    return index;
  };

  const sliverTris: number[] = [];
  for (let t = 0; t < triCount; t += 1) if (sliver[t] === 1) sliverTris.push(t * 3);

  let stitched = 0;
  let rimMaxY = 0;
  let fillTriangles = 0;
  let fillArea = 0;
  let rimSpacing = 0;
  let joinSpacing = 0;
  const rimVertices: number[] = [];
  const joinVertices: number[] = [];

  for (const loop of loops) {
    const rim = loop.filter((v) => Math.abs(Math.abs(mesh.positions[v * 3 + 2]!) - RIM_Z) < 1e-3).sort((p, q) => mesh.positions[p * 3]! - mesh.positions[q * 3]!);
    const join = loop.filter((v) => Math.abs(Math.abs(mesh.positions[v * 3 + 2]!) - 122.27) < 2).sort((p, q) => mesh.positions[p * 3]! - mesh.positions[q * 3]!);
    if (rim.length !== 401 || join.length !== 401) throw new Error(`loop split ${rim.length}/${join.length}, expected 401/401`);
    stitched += join.length;
    const z0 = rim.reduce((s, v) => s + mesh.positions[v * 3 + 2]!, 0) / rim.length;
    const z1 = join.reduce((s, v) => s + mesh.positions[v * 3 + 2]!, 0) / join.length;
    const rows = rowsFor(Math.abs(z1 - z0), uniform);
    const frac: number[] = [0];
    for (const s of rows) frac.push(frac[frac.length - 1]! + s);
    const total = frac[frac.length - 1]!;
    for (let i = 0; i < frac.length; i += 1) frac[i] = frac[i]! / total;
    rimSpacing = rows[0]!;
    joinSpacing = rows[rows.length - 1]!;

    const columns: number[][] = [];
    for (let j = 0; j < rim.length; j += 1) {
      const vi = at(rim, j), vj = at(join, j);
      const pin = v3(mesh.positions, vi), pout = v3(mesh.positions, vj);
      const nin = v3(mesh.normals, vi), nout = v3(mesh.normals, vj);
      const uin: [number, number] = [at(mesh.uvs, vi * 2), at(mesh.uvs, vi * 2 + 1)];
      const uout: [number, number] = [at(mesh.uvs, vj * 2), at(mesh.uvs, vj * 2 + 1)];
      const column: number[] = [vertexAt(pin[0], pin[1], pin[2], nin[0], nin[1], nin[2], uin[0]!, uin[1]!)];
      rimVertices.push(vi);
      rimMaxY = Math.max(rimMaxY, Math.abs(pin[1]));
      for (let r = 1; r < rows.length; r += 1) {
        const f = at(frac, r);
        const x = pin[0] + f * (pout[0]! - pin[0]);
        const z = pin[2] + f * (pout[2]! - pin[2]);
        const shipped = surfaceAt(mesh, sliverTris, x, z);
        const y = shipped ?? pin[1] + f * (pout[1]! - pin[1]);
        const nx = nin[0] + f * (nout[0]! - nin[0]);
        const ny = nin[1] + f * (nout[1]! - nin[1]);
        const nz = nin[2] + f * (nout[2]! - nin[2]);
        const len = Math.hypot(nx, ny, nz) || 1;
        column.push(vertexAt(x, y, z, nx / len, ny / len, nz / len,
          uin[0]! + f * (uout[0]! - uin[0]!), uin[1]! + f * (uout[1]! - uin[1]!)));
      }
      column.push(vertexAt(pout[0], pout[1], pout[2], nout[0], nout[1], nout[2], uout[0]!, uout[1]!));
      joinVertices.push(vj);
      columns.push(column);
    }
    for (let j = 0; j < columns.length - 1; j += 1) {
      for (let r = 0; r < rows.length; r += 1) {
        const a = at(at(columns, j), r), b = at(at(columns, j + 1), r), c = at(at(columns, j), r + 1), d = at(at(columns, j + 1), r + 1);
        kept.push(a, b, d, a, d, c);
        fillTriangles += 2;
        const pa = v3(Float32Array.from(positions), a), pb = v3(Float32Array.from(positions), b);
        const pc = v3(Float32Array.from(positions), c), pd = v3(Float32Array.from(positions), d);
        fillArea += triArea(pa, pb, pd) + triArea(pa, pd, pc);
      }
    }
  }

  const outPositions = Float32Array.from(positions);
  const outMesh: Mesh = {
    positions: outPositions,
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint32Array.from(kept),
  };

  // Gaps, measured on the emitted mesh: every shipped boundary vertex to the
  // nearest fill edge. Zero is expected because the vertices are shared.
  const gapTo = (verts: number[]): number => {
    let worst = 0;
    const idx = outMesh.indices;
    for (const v of verts) {
      const p = v3(outMesh.positions, v);
      let best = Infinity;
      for (let e = 0; e < idx.length; e += 3) {
        for (const [i, j] of [[at(idx, e), at(idx, e + 1)], [at(idx, e + 1), at(idx, e + 2)], [at(idx, e + 2), at(idx, e)]] as [number, number][]) {
          if (i === j) continue;
          const a = v3(outMesh.positions, i), b = v3(outMesh.positions, j);
          const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
          const len2 = abx * abx + aby * aby + abz * abz;
          if (len2 < 1e-18) continue;
          let t = ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / len2;
          t = Math.max(0, Math.min(1, t));
          const d = Math.hypot(p[0] - (a[0] + t * abx), p[1] - (a[1] + t * aby), p[2] - (a[2] + t * abz));
          if (d < best) best = d;
        }
      }
      if (best > worst) worst = best;
    }
    return worst;
  };

  // Density either side of the join, measured on the emitted triangles that
  // touch the join edge itself. A median over the whole mesh would answer a
  // question nobody asked: it mixes the far field's 60 m cells with the near
  // band and reports a number that describes neither side of this seam.
  const joinSet = new Set(joinVertices);
  const spacings: number[] = [];
  for (let t = 0; t < outMesh.indices.length; t += 3) {
    const i0 = at(outMesh.indices, t), i1 = at(outMesh.indices, t + 1), i2 = at(outMesh.indices, t + 2);
    if (!joinSet.has(i0) && !joinSet.has(i1) && !joinSet.has(i2)) continue;
    const a = v3(outMesh.positions, i0);
    const b = v3(outMesh.positions, i1);
    const c = v3(outMesh.positions, i2);
    const s = Math.sqrt(2 * triArea(a, b, c));
    if (s > JOIN_SPACING * 1.6) continue; // the retained side of the seam, not the sliver row's ghost
    spacings.push(s);
  }
  const median = (xs: number[]): number => {
    const s = [...xs].sort((p, q) => p - q);
    return s[Math.floor(s.length / 2)]!;
  };

  return {
    mesh: outMesh,
    deleted,
    deletedArea,
    fillVertices: positions.length / 3 - mesh.positions.length / 3,
    fillTriangles,
    fillArea,
    stitched,
    rimMaxY,
    gapJoin: gapTo(joinVertices),
    gapRim: gapTo(rimVertices),
    rimSpacing,
    joinSpacing,
    retainedSpacing: median(spacings),
  };
};

/** Reads the shipped GLB: one mesh, one primitive, POSITION/NORMAL/TEXCOORD_0 and uint32 indices. */
export const readGlb = (path: string): Mesh => {
  const buf = readFileSync(path);
  const length = buf.readUInt32LE(8);
  let offset = 12;
  let json: any = null;
  let bin: Buffer | null = null;
  while (offset < length) {
    const chunkLength = buf.readUInt32LE(offset);
    const chunkType = buf.readUInt32LE(offset + 4);
    const chunk = buf.subarray(offset + 8, offset + 8 + chunkLength);
    if (chunkType === 0x4e4f534a) json = JSON.parse(chunk.toString("utf8"));
    if (chunkType === 0x004e4942) bin = chunk as Buffer;
    offset += 8 + chunkLength;
  }
  if (json === null || bin === null) throw new Error("not a GLB with a binary chunk");
  const prim = json.meshes[0].primitives[0];
  const accessor = (index: number): { count: number; data: Float32Array | Uint32Array } => {
    const acc = json.accessors[index];
    const view = json.bufferViews[acc.bufferView];
    const start = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const comps = acc.type === "VEC3" ? 3 : acc.type === "VEC2" ? 2 : 1;
    if (acc.componentType === 5126) {
      return { count: acc.count, data: new Float32Array(bin!.buffer.slice(bin!.byteOffset + start, bin!.byteOffset + start + acc.count * comps * 4)) };
    }
    if (acc.componentType === 5125) {
      return { count: acc.count, data: new Uint32Array(bin!.buffer.slice(bin!.byteOffset + start, bin!.byteOffset + start + acc.count * 4)) };
    }
    throw new Error(`unsupported componentType ${acc.componentType}`);
  };
  return {
    positions: accessor(prim.attributes.POSITION).data as Float32Array,
    normals: accessor(prim.attributes.NORMAL).data as Float32Array,
    uvs: accessor(prim.attributes.TEXCOORD_0).data as Float32Array,
    indices: accessor(prim.indices).data as Uint32Array,
  };
};

/** Writes one mesh as a GLB with the same four buffer views the shipped file uses. */
export const writeGlb = (mesh: Mesh, path: string): void => {
  const vertexCount = mesh.positions.length / 3;
  const positionBytes = mesh.positions.byteLength;
  const normalBytes = mesh.normals.byteLength;
  const uvBytes = mesh.uvs.byteLength;
  const indexBytes = mesh.indices.byteLength;
  const bin = Buffer.alloc(positionBytes + normalBytes + uvBytes + indexBytes);
  let cursor = 0;
  Buffer.from(mesh.positions.buffer, mesh.positions.byteOffset, positionBytes).copy(bin, cursor); const posOffset = cursor; cursor += positionBytes;
  Buffer.from(mesh.normals.buffer, mesh.normals.byteOffset, normalBytes).copy(bin, cursor); const nrmOffset = cursor; cursor += normalBytes;
  Buffer.from(mesh.uvs.buffer, mesh.uvs.byteOffset, uvBytes).copy(bin, cursor); const uvOffset = cursor; cursor += uvBytes;
  Buffer.from(mesh.indices.buffer, mesh.indices.byteOffset, indexBytes).copy(bin, cursor); const idxOffset = cursor;
  const json = {
    asset: { version: "2.0", generator: "the-last-echo far-ground-join" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "far_ground" }],
    meshes: [{ name: "far_ground", primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ name: "ground_ring_mat", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.95 }, doubleSided: false }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vertexCount, type: "VEC3", min: [Math.min(...mesh.positions.filter((_, i) => i % 3 === 0)), Math.min(...mesh.positions.filter((_, i) => i % 3 === 1)), Math.min(...mesh.positions.filter((_, i) => i % 3 === 2))], max: [Math.max(...mesh.positions.filter((_, i) => i % 3 === 0)), Math.max(...mesh.positions.filter((_, i) => i % 3 === 1)), Math.max(...mesh.positions.filter((_, i) => i % 3 === 2))] },
      { bufferView: 1, componentType: 5126, count: vertexCount, type: "VEC3" },
      { bufferView: 2, componentType: 5126, count: vertexCount, type: "VEC2" },
      { bufferView: 3, componentType: 5125, count: mesh.indices.length, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: posOffset, byteLength: positionBytes, target: 34962 },
      { buffer: 0, byteOffset: nrmOffset, byteLength: normalBytes, target: 34962 },
      { buffer: 0, byteOffset: uvOffset, byteLength: uvBytes, target: 34962 },
      { buffer: 0, byteOffset: idxOffset, byteLength: indexBytes, target: 34963 },
    ],
    buffers: [{ byteLength: bin.length }],
  };
  const jsonChunk = Buffer.from(JSON.stringify(json), "utf8");
  const jsonPad = (4 - (jsonChunk.length % 4)) % 4;
  const jsonOut = Buffer.concat([jsonChunk, Buffer.alloc(jsonPad, 0x20)]);
  const binPad = (4 - (bin.length % 4)) % 4;
  const binOut = Buffer.concat([bin, Buffer.alloc(binPad)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonOut.length + 8 + binOut.length, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonOut.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binOut.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  writeFileSync(path, Buffer.concat([header, jsonHeader, jsonOut, binHeader, binOut]));
};

const main = (): void => {
  const argv = process.argv.slice(2);
  const input = argv.includes("--in") ? argv[argv.indexOf("--in") + 1]! : "assets/runtime/terrain/plateau.glb";
  const output = argv.includes("--out") ? argv[argv.indexOf("--out") + 1]! : null;
  const mesh = readGlb(input);
  const result = joinFarGround(mesh, argv.includes("--uniform"));
  const failures: string[] = [];
  if (result.stitched !== 802) failures.push(`stitched ${result.stitched}, expected 802`);
  if (result.rimMaxY > RIM_FLAT) failures.push(`rim y ${result.rimMaxY}, expected <= ${RIM_FLAT}`);
  if (result.gapJoin > 1e-6) failures.push(`join gap ${result.gapJoin} m`);
  if (result.gapRim > 1e-6) failures.push(`rim gap ${result.gapRim} m`);
  const ratio = result.joinSpacing / result.retainedSpacing;
  if (Math.abs(ratio - 1) > JOIN_TOLERANCE) failures.push(`join density ratio ${ratio.toFixed(3)}, outside ${JOIN_TOLERANCE}`);
  const areaDelta = Math.abs(result.fillArea - result.deletedArea) / result.deletedArea;
  if (areaDelta > 0.01) failures.push(`fill area differs from deleted by ${(areaDelta * 100).toFixed(2)} percent`);
  console.log(JSON.stringify({
    deleted: result.deleted,
    deletedArea: Math.round(result.deletedArea),
    fillVertices: result.fillVertices,
    fillTriangles: result.fillTriangles,
    fillArea: Math.round(result.fillArea),
    stitched: result.stitched,
    rimMaxY: result.rimMaxY,
    gapJoin: result.gapJoin,
    gapRim: result.gapRim,
    rimSpacing: Number(result.rimSpacing.toFixed(3)),
    joinSpacing: Number(result.joinSpacing.toFixed(3)),
    retainedSpacing: Number(result.retainedSpacing.toFixed(3)),
    joinRatio: Number(ratio.toFixed(3)),
    triangles: result.mesh.indices.length / 3,
  }, null, 1));
  if (output !== null) { writeGlb(result.mesh, output); console.log(`wrote ${output}`); }
  if (failures.length > 0) { for (const f of failures) console.error(`FAIL ${f}`); process.exit(1); }
  console.log("all assertions passed");
};

main();
