// Fixtures: a valid kit piece and deliberately broken variants of it.
//
// The valid piece is a subdivided box: 6 face groups, UVs in metres, all faces
// tagged plain, one sandstone material. It is manifold after welding, has
// positive volume, and its LOD chain hits the required ratios.

import { at, type Piece, type PieceMesh } from '@echo/masonry-ci';

export interface BoxOptions {
  id?: string;
  length: number;
  height: number;
  depth: number;
  grid: number; // subdivisions per edge
  amplitude?: number;
}

/** Builds a closed, welded-by-position box with per-face UVs in metres. */
export function makeBox(opts: BoxOptions): PieceMesh {
  const { length: L, height: H, depth: D, grid: N } = opts;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const faceGroup: number[] = [];
  const faceTag: ('plain' | 'carved')[] = [];
  const faceMaterial: string[] = [];

  const hx = L / 2;
  const hy = H / 2;
  const hz = D / 2;

  // Each face: origin corner, two edge vectors, and the two in-plane extents.
  const faces: { o: [number, number, number]; u: [number, number, number]; v: [number, number, number]; uLen: number; vLen: number }[] = [
    { o: [-hx, -hy, hz], u: [L, 0, 0], v: [0, H, 0], uLen: L, vLen: H }, // +z
    { o: [hx, -hy, -hz], u: [-L, 0, 0], v: [0, H, 0], uLen: L, vLen: H }, // -z
    { o: [hx, -hy, hz], u: [0, 0, -D], v: [0, H, 0], uLen: D, vLen: H }, // +x
    { o: [-hx, -hy, -hz], u: [0, 0, D], v: [0, H, 0], uLen: D, vLen: H }, // -x
    { o: [-hx, hy, hz], u: [L, 0, 0], v: [0, 0, -D], uLen: L, vLen: D }, // +y
    { o: [-hx, -hy, -hz], u: [L, 0, 0], v: [0, 0, D], uLen: L, vLen: D } // -y
  ];

  faces.forEach((f, fi) => {
    const base = positions.length / 3;
    for (let j = 0; j <= N; j++) {
      for (let i = 0; i <= N; i++) {
        const a = i / N;
        const b = j / N;
        positions.push(
          f.o[0] + f.u[0] * a + f.v[0] * b,
          f.o[1] + f.u[1] * a + f.v[1] * b,
          f.o[2] + f.u[2] * a + f.v[2] * b
        );
        // UVs in metres: walk the face with the real edge lengths.
        uvs.push(a * f.uLen, b * f.vLen);
      }
    }
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const p00 = base + j * (N + 1) + i;
        const p10 = p00 + 1;
        const p01 = p00 + (N + 1);
        const p11 = p01 + 1;
        indices.push(p00, p10, p11);
        indices.push(p00, p11, p01);
        faceGroup.push(fi, fi);
        faceTag.push('plain', 'plain');
        faceMaterial.push('sandstone', 'sandstone');
      }
    }
  });

  return {
    positions: new Float32Array(positions),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
    faceGroup: new Int32Array(faceGroup),
    faceTag,
    faceMaterial,
    amplitude: opts.amplitude ?? 0.002,
    uvTileSize: 1
  };
}

export function makePiece(overrides: Partial<Piece> = {}): Piece {
  const length = 1.0;
  const height = 0.5;
  const depth = 0.8;
  const lod0 = makeBox({ length, height, depth, grid: 20 });
  const lod1 = makeBox({ length, height, depth, grid: 13 });
  const lod2 = makeBox({ length, height, depth, grid: 8 });
  return {
    id: 'block.ashlar.large',
    seed: 42,
    params: { length, height, depth },
    footprintKeys: ['length', 'height', 'depth'],
    foundation: 'cut-floor',
    budget: lod0.indices.length / 3,
    lods: [
      { level: 0, mesh: lod0 },
      { level: 1, mesh: lod1 },
      { level: 2, mesh: lod2 }
    ],
    ...overrides
  };
}

/** Deterministic generator used by the determinism assertion. */
export function generateBox(seed: number): PieceMesh {
  const rand = mulberry32(seed);
  const jitter = 1 + (rand() - 0.5) * 0.01;
  return makeBox({ length: 1.0 * jitter, height: 0.5, depth: 0.8, grid: 8 });
}

export function mulberry32(a: number): () => number {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Copies a mesh so a test can break it without touching the fixture. */
export function cloneMesh(mesh: PieceMesh): PieceMesh {
  return {
    positions: new Float32Array(mesh.positions),
    uvs: new Float32Array(mesh.uvs),
    indices: new Uint32Array(mesh.indices),
    faceGroup: new Int32Array(mesh.faceGroup),
    faceTag: [...mesh.faceTag],
    faceMaterial: [...mesh.faceMaterial],
    amplitude: mesh.amplitude,
    uvTileSize: mesh.uvTileSize
  };
}

/**
 * A stepped block: an L-shaped profile extruded along z. This is the case the
 * per-face UV assertion exists for. An object-level check compares the whole
 * UV bounding box with the whole 3D bounding box and gets a wrong answer here,
 * because the piece has faces at two depths with different real sizes.
 *
 * Profile (x,y), CCW: (0,0) (2,0) (2,1) (1,1) (1,2) (0,2), extruded 0..depth.
 */
export function makeStepped(depth = 0.5): PieceMesh {
  const profile: [number, number][] = [
    [0, 0],
    [2, 0],
    [2, 1],
    [1, 1],
    [1, 2],
    [0, 2]
  ];
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const faceGroup: number[] = [];
  const faceTag: ('plain' | 'carved')[] = [];
  const faceMaterial: string[] = [];

  const push = (x: number, y: number, z: number, u: number, v: number): number => {
    positions.push(x, y, z);
    uvs.push(u, v);
    return positions.length / 3 - 1;
  };
  const tri = (a: number, b: number, c: number, group: number): void => {
    indices.push(a, b, c);
    faceGroup.push(group);
    faceTag.push('plain');
    faceMaterial.push('sandstone');
  };

  // Caps: two rectangles, each two triangles, wound CCW in the xy plane.
  // Three rectangles whose union is the L. The seams between them must line up
  // vertex for vertex, or the caps stop being manifold.
  const rects: [number, number][][] = [
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1]
    ],
    [
      [1, 0],
      [2, 0],
      [2, 1],
      [1, 1]
    ],
    [
      [0, 1],
      [1, 1],
      [1, 2],
      [0, 2]
    ]
  ];
  rects.forEach((rect, ri) => {
    const top = rect.map(([x, y]) => push(x, y, depth, x, y));
    tri(at(top, 0), at(top, 1), at(top, 2), 0);
    tri(at(top, 0), at(top, 2), at(top, 3), 0);
    const bottom = rect.map(([x, y]) => push(x, y, 0, x, y));
    tri(at(bottom, 0), at(bottom, 2), at(bottom, 1), 1);
    tri(at(bottom, 0), at(bottom, 3), at(bottom, 2), 1);
    void ri;
  });

  // Walls along the true outline only, subdivided wherever a cap vertex lands on
  // the segment. Without that, the wall's edge and the cap's edges disagree and
  // the solid stops being manifold.
  const capPoints: [number, number][] = [];
  for (const rect of rects) for (const pt of rect) capPoints.push(pt);

  profile.forEach((p, i) => {
    const q = at(profile, (i + 1) % profile.length);
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const len = Math.hypot(dx, dy);
    const cuts = new Set<number>([0, 1]);
    for (const c of capPoints) {
      const t = ((c[0] - p[0]) * dx + (c[1] - p[1]) * dy) / (len * len);
      if (t <= 0 || t >= 1) continue;
      const ex = p[0] + dx * t - c[0];
      const ey = p[1] + dy * t - c[1];
      if (Math.hypot(ex, ey) < 1e-9) cuts.add(t);
    }
    const ts = [...cuts].sort((a, b) => a - b);
    const g = 2 + i;
    for (let k = 0; k < ts.length - 1; k++) {
      const t0 = at(ts, k);
      const t1 = at(ts, k + 1);
      const a: [number, number] = [p[0] + dx * t0, p[1] + dy * t0];
      const b: [number, number] = [p[0] + dx * t1, p[1] + dy * t1];
      const u0 = len * t0;
      const u1 = len * t1;
      const a0 = push(a[0], a[1], 0, u0, 0);
      const b0 = push(b[0], b[1], 0, u1, 0);
      const b1 = push(b[0], b[1], depth, u1, depth);
      const a1 = push(a[0], a[1], depth, u0, depth);
      tri(a0, b0, b1, g);
      tri(a0, b1, a1, g);
    }
  });

  return {
    positions: new Float32Array(positions),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
    faceGroup: new Int32Array(faceGroup),
    faceTag,
    faceMaterial,
    amplitude: 0.002,
    uvTileSize: 1
  };
}
