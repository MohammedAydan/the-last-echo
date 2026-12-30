// CI assertions for the masonry kit.
//
// One exported function per assertion. Every failure throws AssertionError with
// the piece id and the number that failed, so CI output names the piece and the
// measurement rather than "assertion failed".
//
// None of these read the generator. They take the geometry a generator produced
// plus the parameters it was given, and check the relationship between the two.

import {
  AssertionError,
  CARVING_MATERIALS,
  fail,
  type Piece,
  type PieceLod,
  type PieceMesh
} from './types.js';

const WELD_EPS = 1e-6; // metres, position quantisation for welding
const UV_TOLERANCE = 1e-3; // 1 mm, per-face UV density tolerance
const FOOTPRINT_TOLERANCE = 2e-3; // 2 mm
const BUDGET_TOLERANCE = 0.1; // 10 %
const LOD1_RATIO = 0.4;
const LOD1_TOLERANCE = 0.03;
const LOD2_RATIO = 0.15;
const LOD2_TOLERANCE = 0.02;
const KIT_TOTAL_LIMIT = 40_000;
const CARVE_TOLERANCE = 1e-3; // 1 mm on top of the declared amplitude

/**
 * Reads one element of a typed array or array, or stops the run.
 *
 * The assertions index typed arrays positionally by design: a triangle is
 * indices[3t], indices[3t+1], indices[3t+2]. Under `noUncheckedIndexedAccess`
 * every one of those reads is `T | undefined`, and the tempting fixes are a
 * cast or a config exception, both of which let a short buffer read as
 * undefined and compare as if it were nothing. A checker that can pass a mesh
 * with its last vertex missing is worse than no checker, so a read past the end
 * throws with the index and the length in it.
 */
export function at<T>(a: ArrayLike<T>, i: number): T {
  const v = a[i];
  if (v === undefined) {
    throw new Error(`index ${i} out of bounds (length ${a.length})`);
  }
  return v;
}

export interface AssertionResult {
  pieceId: string;
  assertion: string;
  value: number | string;
}

/** LOD0 of a piece, or a stop: a piece with no meshes is not a piece. */
function lod0(piece: Piece): PieceLod {
  const first = piece.lods[0];
  if (first === undefined) {
    throw new Error(`piece ${piece.id} has no LOD0`);
  }
  return first;
}

function triangleCount(mesh: PieceMesh): number {
  return mesh.indices.length / 3;
}

function vertex(mesh: PieceMesh, i: number): [number, number, number] {
  return [at(mesh.positions, i * 3), at(mesh.positions, i * 3 + 1), at(mesh.positions, i * 3 + 2)];
}

function uv(mesh: PieceMesh, i: number): [number, number] {
  return [at(mesh.uvs, i * 2), at(mesh.uvs, i * 2 + 1)];
}

function sub(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function length(a: [number, number, number]): number {
  return Math.hypot(a[0], a[1], a[2]);
}

/** Map every vertex to a weld id, so duplicated vertices on a seam count as one. */
function weldMap(mesh: PieceMesh): Int32Array {
  const map = new Int32Array(mesh.positions.length / 3);
  const seen = new Map<string, number>();
  const q = 1 / WELD_EPS;
  for (let i = 0; i < map.length; i++) {
    const p = vertex(mesh, i);
    const key = `${Math.round(p[0] * q)},${Math.round(p[1] * q)},${Math.round(p[2] * q)}`;
    const hit = seen.get(key);
    if (hit === undefined) {
      seen.set(key, i);
      map[i] = i;
    } else {
      map[i] = hit;
    }
  }
  return map;
}

/** 1. Every edge is shared by exactly two faces. */
export function assertManifold(pieceId: string, mesh: PieceMesh): AssertionResult {
  const weld = weldMap(mesh);
  const edges = new Map<string, number>();
  for (let t = 0; t < triangleCount(mesh); t++) {
    const a = at(weld, at(mesh.indices, t * 3));
    const b = at(weld, at(mesh.indices, t * 3 + 1));
    const c = at(weld, at(mesh.indices, t * 3 + 2));
    const edgePairs: [number, number][] = [
      [a, b],
      [b, c],
      [c, a]
    ];
    for (const [u, v] of edgePairs) {
      const key = u < v ? `${u}:${v}` : `${v}:${u}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  let worstKey = '';
  let worst = 2;
  for (const [key, count] of edges) {
    if (count !== 2 && Math.abs(count - 2) > Math.abs(worst - 2)) {
      worst = count;
      worstKey = key;
    }
  }
  if (worst !== 2) {
    fail(pieceId, 'manifold', `edge ${worstKey} is shared by ${worst} faces, expected 2`);
  }
  return { pieceId, assertion: 'manifold', value: edges.size };
}

/** 2. Winding is consistent and outward: the signed volume is positive. */
export function assertNormalsOutward(pieceId: string, mesh: PieceMesh): AssertionResult {
  let volume = 0;
  for (let t = 0; t < triangleCount(mesh); t++) {
    const a = vertex(mesh, at(mesh.indices, t * 3));
    const b = vertex(mesh, at(mesh.indices, t * 3 + 1));
    const c = vertex(mesh, at(mesh.indices, t * 3 + 2));
    volume += dot(a, cross(b, c)) / 6;
  }
  if (!(volume > 0)) {
    fail(pieceId, 'normals-outward', `signed volume ${volume.toFixed(6)} m3 is not positive`);
  }
  return { pieceId, assertion: 'normals-outward', value: volume };
}

/**
 * 3. Per-face UV density: for every triangle, each 3D edge length must equal the
 *    matching UV edge length in metres within 1 mm.
 *
 *    Per face, not per object: an object-level bounding-box comparison passes a
 *    box and fails a stepped piece for the wrong reason.
 */
export function assertUvDensityPerFace(pieceId: string, mesh: PieceMesh): AssertionResult {
  const tile = mesh.uvTileSize;
  if (!(typeof tile === 'number') || !(tile > 0)) {
    fail(pieceId, 'uv-density', 'uvTileSize is missing or not positive, so the expected UV scale is unknown');
  }
  let worst = 0;
  let worstFace = -1;
  for (let t = 0; t < triangleCount(mesh); t++) {
    const i0 = at(mesh.indices, t * 3);
    const i1 = at(mesh.indices, t * 3 + 1);
    const i2 = at(mesh.indices, t * 3 + 2);
    const pairs: [number, number][] = [
      [i0, i1],
      [i1, i2],
      [i2, i0]
    ];
    for (const [p, q] of pairs) {
      const len3d = length(sub(vertex(mesh, p), vertex(mesh, q)));
      const a = uv(mesh, p);
      const b = uv(mesh, q);
      const lenUv = Math.hypot(a[0] - b[0], a[1] - b[1]);
      // One UV unit is one tile, so the UV edge should be the 3D edge divided
      // by the tile size in metres. tile = 1 means UVs authored in metres.
      const err = Math.abs(lenUv - len3d / tile);
      if (err > worst) {
        worst = err;
        worstFace = t;
      }
    }
  }
  if (worst > UV_TOLERANCE) {
    fail(
      pieceId,
      'uv-density',
      `triangle ${worstFace} (face group ${worstFace < 0 ? 'none' : at(mesh.faceGroup, worstFace)}) has UV length ` +
        `${(worst * 1000).toFixed(2)} mm off ${(1 / tile).toFixed(3)} x its 3D length ` +
        `(tile ${tile} m), tolerance ${UV_TOLERANCE * 1000} mm`
    );
  }
  return { pieceId, assertion: 'uv-density', value: worst };
}

/** 4. The same (params, seed) twice produces byte-identical geometry. */
export function assertDeterministic(
  pieceId: string,
  generate: () => PieceMesh
): AssertionResult {
  const a = generate();
  const b = generate();
  for (const key of ['positions', 'indices', 'uvs'] as const) {
    const left = a[key];
    const right = b[key];
    if (left.length !== right.length) {
      fail(pieceId, 'determinism', `${key} length differs between runs (${left.length} vs ${right.length})`);
    }
    const la = new Uint8Array(left.buffer, left.byteOffset, left.byteLength);
    const lb = new Uint8Array(right.buffer, right.byteOffset, right.byteLength);
    for (let i = 0; i < la.length; i++) {
      if (at(la, i) !== at(lb, i)) {
        fail(pieceId, 'determinism', `${key} byte ${i} differs between two runs of the same seed`);
      }
    }
  }
  return { pieceId, assertion: 'determinism', value: triangleCount(a) };
}

/**
 * 5a. The row budget is a ceiling, not a target: over 10% fails, under does not.
 * The signed percentage is returned either way, so a piece that comes in far
 * under is visible in the log without blocking the build.
 */
export function assertBudget(piece: Piece): AssertionResult {
  const tris = triangleCount(lod0(piece).mesh);
  const ratio = tris / piece.budget;
  const over = (ratio - 1) * 100;
  if (over > BUDGET_TOLERANCE * 100) {
    fail(
      piece.id,
      'budget',
      `${tris} triangles is ${over.toFixed(1)}% over its row budget of ${piece.budget}`
    );
  }
  return { pieceId: piece.id, assertion: 'budget', value: `${tris} (${over >= 0 ? '+' : ''}${over.toFixed(1)}%)` };
}

/** 5b. The kit total stays under the kit limit. */
export function assertKitTotal(pieces: Piece[]): AssertionResult {
  const total = pieces.reduce((sum, p) => sum + triangleCount(lod0(p).mesh), 0);
  if (total >= KIT_TOTAL_LIMIT) {
    fail('kit', 'kit-total', `${total} triangles is at or over the kit limit of ${KIT_TOTAL_LIMIT}`);
  }
  return { pieceId: 'kit', assertion: 'kit-total', value: total };
}

/** 6. LOD1 at 40% ±3 of LOD0, LOD2 at 15% ±2 of LOD0. */
export function assertLodRatios(piece: Piece): AssertionResult {
  const lod = (level: 0 | 1 | 2): number => {
    const found = piece.lods.find((l) => l.level === level);
    if (!found) fail(piece.id, 'lod-ratios', `LOD${level} is missing`);
    return triangleCount(found.mesh);
  };
  const l0 = lod(0);
  const r1 = lod(1) / l0;
  const r2 = lod(2) / l0;
  if (Math.abs(r1 - LOD1_RATIO) > LOD1_TOLERANCE) {
    fail(piece.id, 'lod-ratios', `LOD1 is ${(r1 * 100).toFixed(1)}% of LOD0, expected ${LOD1_RATIO * 100}% ±${LOD1_TOLERANCE * 100}`);
  }
  if (Math.abs(r2 - LOD2_RATIO) > LOD2_TOLERANCE) {
    fail(piece.id, 'lod-ratios', `LOD2 is ${(r2 * 100).toFixed(1)}% of LOD0, expected ${LOD2_RATIO * 100}% ±${LOD2_TOLERANCE * 100}`);
  }
  return { pieceId: piece.id, assertion: 'lod-ratios', value: `${r1.toFixed(3)}/${r2.toFixed(3)}` };
}

/** 7. The bounding box matches the parameter values within 2 mm. */
export function assertFootprint(piece: Piece): AssertionResult {
  const mesh = lod0(piece).mesh;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length / 3; i++) {
    const p = vertex(mesh, i);
    for (let k = 0; k < 3; k++) {
      if (at(p, k) < at(min, k)) min[k] = at(p, k);
      if (at(p, k) > at(max, k)) max[k] = at(p, k);
    }
  }
  for (let k = 0; k < 3; k++) {
    const key = at(piece.footprintKeys, k);
    const expected = piece.params[key];
    if (expected === undefined) {
      fail(piece.id, 'footprint', `parameter "${key}" is missing, so the footprint cannot be checked`);
    }
    const actual = at(max, k) - at(min, k);
    if (Math.abs(actual - expected) > FOOTPRINT_TOLERANCE) {
      fail(
        piece.id,
        'footprint',
        `axis ${at(['x', 'y', 'z'], k)} measures ${(actual * 1000).toFixed(1)} mm but param "${key}" says ` +
          `${(expected * 1000).toFixed(1)} mm (tolerance ${FOOTPRINT_TOLERANCE * 1000} mm)`
      );
    }
  }
  return { pieceId: piece.id, assertion: 'footprint', value: 'ok' };
}

/**
 * 8. The foundation label is one of the values the enum actually has.
 *
 * The set is an argument, not a constant in this file: `FOUNDATION_KINDS` lives
 * in `@echo/shared-contracts` and is re-exported from the `@echo/masonry` root.
 * An empty set is a failure of its own, because a guard with nothing to check
 * against would pass every label.
 */
export function assertFoundationLabel(piece: Piece, kinds: readonly string[]): AssertionResult {
  if (kinds.length === 0) {
    fail(piece.id, 'foundation-label', 'no valid foundation set was supplied, so nothing can be checked');
  }
  if (!kinds.includes(piece.foundation)) {
    fail(
      piece.id,
      'foundation-label',
      `"${piece.foundation}" is not in FOUNDATION_KINDS (${kinds.join(', ')})`
    );
  }
  return { pieceId: piece.id, assertion: 'foundation-label', value: piece.foundation };
}


type Mat3 = [number[], number[], number[]];

/** Eigenvector of the smallest eigenvalue of a symmetric 3x3, by cyclic Jacobi. */
function smallestEigenvector(m: Mat3): [number, number, number] {
  const a: Mat3 = [at(m, 0).slice(), at(m, 1).slice(), at(m, 2).slice()];
  const v: Mat3 = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1]
  ];
  for (let sweep = 0; sweep < 32; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++) {
      for (let q = p + 1; q < 3; q++) off += Math.abs(at(at(a, p), q));
    }
    if (off < 1e-18) break;
    for (let p = 0; p < 3; p++) {
      for (let q = p + 1; q < 3; q++) {
        const apq = at(at(a, p), q);
        if (Math.abs(apq) < 1e-24) continue;
        const theta = (at(at(a, q), q) - at(at(a, p), p)) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < 3; k++) {
          const row = at(a, k);
          const akp = at(row, p);
          const akq = at(row, q);
          row[p] = c * akp - s * akq;
          row[q] = s * akp + c * akq;
        }
        for (let k = 0; k < 3; k++) {
          const apk = at(at(a, p), k);
          const aqk = at(at(a, q), k);
          at(a, p)[k] = c * apk - s * aqk;
          at(a, q)[k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 3; k++) {
          const vkp = at(at(v, k), p);
          const vkq = at(at(v, k), q);
          at(v, k)[p] = c * vkp - s * vkq;
          at(v, k)[q] = s * vkp + c * vkq;
        }
      }
    }
  }
  let best = 0;
  for (let i = 1; i < 3; i++) {
    if (at(at(a, i), i) < at(at(a, best), best)) best = i;
  }
  const out: [number, number, number] = [at(at(v, 0), best), at(at(v, 1), best), at(at(v, 2), best)];
  const len = Math.hypot(out[0], out[1], out[2]) || 1;
  return [out[0] / len, out[1] / len, out[2] / len];
}

/**
 * 9. No carved detail.
 *    - every vertex of a face tagged `plain` lies within amplitude + 1 mm of that
 *      face group's least-squares plane;
 *    - no material from the carving set is bound to any triangle.
 */
export function assertNoCarvedDetail(pieceId: string, mesh: PieceMesh): AssertionResult {
  for (let t = 0; t < triangleCount(mesh); t++) {
    const material = at(mesh.faceMaterial, t);
    if ((CARVING_MATERIALS as readonly string[]).includes(material)) {
      fail(pieceId, 'no-carved-detail', `triangle ${t} binds carving material "${material}"`);
    }
  }

  const groups = new Map<number, Set<number>>();
  const plainGroups = new Set<number>();
  for (let t = 0; t < triangleCount(mesh); t++) {
    const g = at(mesh.faceGroup, t);
    if (!groups.has(g)) groups.set(g, new Set());
    const set = groups.get(g)!;
    set.add(at(mesh.indices, t * 3));
    set.add(at(mesh.indices, t * 3 + 1));
    set.add(at(mesh.indices, t * 3 + 2));
    if (at(mesh.faceTag, t) === 'plain') plainGroups.add(g);
  }

  let worst = 0;
  let worstGroup = -1;
  for (const g of plainGroups) {
    const verts = [...groups.get(g)!];
    if (verts.length < 3) continue;
    // Least-squares plane: centroid plus the eigenvector of the covariance
    // matrix with the smallest eigenvalue.
    const centroid: [number, number, number] = [0, 0, 0];
    for (const v of verts) {
      const p = vertex(mesh, v);
      centroid[0] += p[0] / verts.length;
      centroid[1] += p[1] / verts.length;
      centroid[2] += p[2] / verts.length;
    }
    let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
    for (const v of verts) {
      const d = sub(vertex(mesh, v), centroid);
      xx += d[0] * d[0];
      xy += d[0] * d[1];
      xz += d[0] * d[2];
      yy += d[1] * d[1];
      yz += d[1] * d[2];
      zz += d[2] * d[2];
    }
    let normal = smallestEigenvector([
      [xx, xy, xz],
      [xy, yy, yz],
      [xz, yz, zz]
    ]);
    const len = length(normal);
    if (len === 0) continue;
    normal = [normal[0] / len, normal[1] / len, normal[2] / len];
    for (const v of verts) {
      const d = Math.abs(dot(sub(vertex(mesh, v), centroid), normal));
      if (d > worst) {
        worst = d;
        worstGroup = g;
      }
    }
  }
  if (mesh.amplitude === null || mesh.amplitude === undefined) {
    fail(
      pieceId,
      'no-carved-detail',
      'amplitude is null: this mesh has not been measured, so the flatness check cannot pass it'
    );
  }
  const allowed = mesh.amplitude + CARVE_TOLERANCE;
  if (worst > allowed) {
    fail(
      pieceId,
      'no-carved-detail',
      `face group ${worstGroup} has a vertex ${(worst * 1000).toFixed(2)} mm off its plane, ` +
        `allowed ${(allowed * 1000).toFixed(2)} mm (amplitude ${(mesh.amplitude * 1000).toFixed(2)} mm + 1 mm)`
    );
  }
  return { pieceId, assertion: 'no-carved-detail', value: worst };
}

/** Runs every per-mesh assertion and returns the results, throwing on the first failure. */
export function assertPiece(piece: Piece, kinds: readonly string[]): AssertionResult[] {
  try {
    return runAll(piece, kinds);
  } catch (err) {
    // A short buffer stops the run from deep inside a loop, where there is no
    // piece id to hand. CI is owed the piece anyway.
    if (err instanceof AssertionError) throw err;
    fail(piece.id, 'buffer', err instanceof Error ? err.message : String(err));
  }
}

function runAll(piece: Piece, kinds: readonly string[]): AssertionResult[] {
  const mesh = lod0(piece).mesh;
  return [
    assertManifold(piece.id, mesh),
    assertNormalsOutward(piece.id, mesh),
    assertUvDensityPerFace(piece.id, mesh),
    assertBudget(piece),
    assertLodRatios(piece),
    assertFootprint(piece),
    assertFoundationLabel(piece, kinds),
    assertNoCarvedDetail(piece.id, mesh)
  ];
}

export { AssertionError };
