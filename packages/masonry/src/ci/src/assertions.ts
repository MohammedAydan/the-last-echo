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

export interface AssertionResult {
  pieceId: string;
  assertion: string;
  value: number | string;
}

function triangleCount(mesh: PieceMesh): number {
  return mesh.indices.length / 3;
}

function vertex(mesh: PieceMesh, i: number): [number, number, number] {
  return [mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]];
}

function uv(mesh: PieceMesh, i: number): [number, number] {
  return [mesh.uvs[i * 2], mesh.uvs[i * 2 + 1]];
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
    const a = weld[mesh.indices[t * 3]];
    const b = weld[mesh.indices[t * 3 + 1]];
    const c = weld[mesh.indices[t * 3 + 2]];
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a]
    ]) {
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
    const a = vertex(mesh, mesh.indices[t * 3]);
    const b = vertex(mesh, mesh.indices[t * 3 + 1]);
    const c = vertex(mesh, mesh.indices[t * 3 + 2]);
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
    const i0 = mesh.indices[t * 3];
    const i1 = mesh.indices[t * 3 + 1];
    const i2 = mesh.indices[t * 3 + 2];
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
      `triangle ${worstFace} (face group ${mesh.faceGroup[worstFace]}) has UV length ` +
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
      if (la[i] !== lb[i]) {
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
  const tris = triangleCount(piece.lods[0].mesh);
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
  const total = pieces.reduce((sum, p) => sum + triangleCount(p.lods[0].mesh), 0);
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
  const mesh = piece.lods[0].mesh;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length / 3; i++) {
    const p = vertex(mesh, i);
    for (let k = 0; k < 3; k++) {
      if (p[k] < min[k]) min[k] = p[k];
      if (p[k] > max[k]) max[k] = p[k];
    }
  }
  for (let k = 0; k < 3; k++) {
    const key = piece.footprintKeys[k];
    const expected = piece.params[key];
    if (expected === undefined) {
      fail(piece.id, 'footprint', `parameter "${key}" is missing, so the footprint cannot be checked`);
    }
    const actual = max[k] - min[k];
    if (Math.abs(actual - expected) > FOOTPRINT_TOLERANCE) {
      fail(
        piece.id,
        'footprint',
        `axis ${'xyz'[k]} measures ${(actual * 1000).toFixed(1)} mm but param "${key}" says ` +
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


/** Eigenvector of the smallest eigenvalue of a symmetric 3x3, by cyclic Jacobi. */
function smallestEigenvector(m: number[][]): [number, number, number] {
  const a = [
    [m[0][0], m[0][1], m[0][2]],
    [m[1][0], m[1][1], m[1][2]],
    [m[2][0], m[2][1], m[2][2]]
  ];
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1]
  ];
  for (let sweep = 0; sweep < 32; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) off += Math.abs(a[p][q]);
    if (off < 1e-18) break;
    for (let p = 0; p < 3; p++) {
      for (let q = p + 1; q < 3; q++) {
        if (Math.abs(a[p][q]) < 1e-24) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < 3; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < 3; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 3; k++) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  let best = 0;
  for (let i = 1; i < 3; i++) if (a[i][i] < a[best][best]) best = i;
  const out: [number, number, number] = [v[0][best], v[1][best], v[2][best]];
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
    if ((CARVING_MATERIALS as readonly string[]).includes(mesh.faceMaterial[t])) {
      fail(pieceId, 'no-carved-detail', `triangle ${t} binds carving material "${mesh.faceMaterial[t]}"`);
    }
  }

  const groups = new Map<number, Set<number>>();
  const plainGroups = new Set<number>();
  for (let t = 0; t < triangleCount(mesh); t++) {
    const g = mesh.faceGroup[t];
    if (!groups.has(g)) groups.set(g, new Set());
    const set = groups.get(g)!;
    set.add(mesh.indices[t * 3]);
    set.add(mesh.indices[t * 3 + 1]);
    set.add(mesh.indices[t * 3 + 2]);
    if (mesh.faceTag[t] === 'plain') plainGroups.add(g);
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
  const mesh = piece.lods[0].mesh;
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
