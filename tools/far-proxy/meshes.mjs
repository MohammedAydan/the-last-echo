// Structure-shaped stand-ins, and the mesh helpers the tools share.
//
// These are not the runtime's meshes. They are built to match how the runtime
// constructs those structures (a ring of 2.4 m wall pieces around the cut plus a
// slab floor; a heap with lumps and drag marks), so a budget can be measured
// before the real meshes are extracted. Every number in the README says so.

/** Axis-aligned box as a triangle soup, optionally subdivided per face. */
export function boxAt(cx, cy, cz, w, h, d, grid = 1) {
  const out = { positions: [], indices: [] };
  const faces = [
    { o: [-w / 2, -h / 2, d / 2], u: [w, 0, 0], v: [0, h, 0] },
    { o: [w / 2, -h / 2, -d / 2], u: [-w, 0, 0], v: [0, h, 0] },
    { o: [w / 2, -h / 2, d / 2], u: [0, 0, -d], v: [0, h, 0] },
    { o: [-w / 2, -h / 2, -d / 2], u: [0, 0, d], v: [0, h, 0] },
    { o: [-w / 2, h / 2, d / 2], u: [w, 0, 0], v: [0, 0, -d] },
    { o: [-w / 2, -h / 2, -d / 2], u: [w, 0, 0], v: [0, 0, d] }
  ];
  for (const f of faces) {
    const base = out.positions.length / 3;
    for (let j = 0; j <= grid; j++) {
      for (let i = 0; i <= grid; i++) {
        const a = i / grid;
        const b = j / grid;
        out.positions.push(
          f.o[0] + f.u[0] * a + f.v[0] * b + cx,
          f.o[1] + f.u[1] * a + f.v[1] * b + cy,
          f.o[2] + f.u[2] * a + f.v[2] * b + cz
        );
      }
    }
    for (let j = 0; j < grid; j++) {
      for (let i = 0; i < grid; i++) {
        const p = base + j * (grid + 1) + i;
        out.indices.push(p, p + 1, p + grid + 2, p, p + grid + 2, p + grid + 1);
      }
    }
  }
  return out;
}

/** Concatenates meshes into one index space. */
export function merge(parts) {
  const positions = [];
  const indices = [];
  for (const part of parts) {
    const base = positions.length / 3;
    positions.push(...part.positions);
    for (const i of part.indices) indices.push(base + i);
  }
  return { positions, indices };
}

/** Welds coincident vertices, which is what a simplifier needs to see a solid. */
export function weld(mesh, eps = 1e-4) {
  const q = 1 / eps;
  const map = new Map();
  const positions = [];
  const indices = [];
  const remap = [];
  for (let i = 0; i < mesh.positions.length / 3; i++) {
    const x = mesh.positions[i * 3];
    const y = mesh.positions[i * 3 + 1];
    const z = mesh.positions[i * 3 + 2];
    const key = `${Math.round(x * q)},${Math.round(y * q)},${Math.round(z * q)}`;
    let at = map.get(key);
    if (at === undefined) {
      at = positions.length / 3;
      map.set(key, at);
      positions.push(x, y, z);
    }
    remap.push(at);
  }
  for (const i of mesh.indices) indices.push(remap[i]);
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/**
 * pit_main as the runtime builds it: a ring of walls around an 18 x 12 m cut,
 * 2.8 m deep, in ~2.4 m pieces, plus a slab floor. 3,888 triangles at grid 3,
 * against the 3,060 the probe measures for the real one.
 */
export function pitLike(grid = 3) {
  const W = 18;
  const D = 12;
  const H = 2.8;
  const parts = [];
  const pieces = 8;
  for (let i = 0; i < pieces; i++) {
    const w = W / pieces;
    parts.push(boxAt(-W / 2 + w * (i + 0.5), -H / 2, -D / 2, w, H, 0.5, grid));
    parts.push(boxAt(-W / 2 + w * (i + 0.5), -H / 2, D / 2, w, H, 0.5, grid));
  }
  for (let i = 0; i < pieces; i++) {
    const d = D / pieces;
    parts.push(boxAt(-W / 2, -H / 2, -D / 2 + d * (i + 0.5), 0.5, H, d, grid));
    parts.push(boxAt(W / 2, -H / 2, -D / 2 + d * (i + 0.5), 0.5, H, d, grid));
  }
  for (let i = 0; i < 4; i++) {
    parts.push(boxAt(-W / 2 + (W / 4) * (i + 0.5), -H, 0, W / 4, 0.2, D, grid));
  }
  return merge(parts);
}

/**
 * spoil_main as the runtime builds it: a heap, not a box. Eight metres by six,
 * 2.6 m high, with the lumps and drag marks the builder puts on it. This is the
 * case where a simplifier has something to lose, because the surface is not
 * planar and every collapsed edge moves it.
 */
export function heapLike(n = 40) {
  const W = 8;
  const D = 6;
  const H = 2.6;
  const positions = [];
  const indices = [];
  const hash = (x, y) => {
    const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    return s - Math.floor(s);
  };
  const height = (u, v) => {
    const r = Math.min(1, Math.hypot(u, v) * 1.05);
    const dome = H * Math.pow(1 - r * r, 1.4);
    const lumps = 0.16 * Math.sin(u * 9) * Math.cos(v * 7) + 0.09 * hash(Math.round(u * 20), Math.round(v * 20));
    return Math.max(0, dome + lumps * (1 - r));
  };
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const u = (i / n) * 2 - 1;
      const v = (j / n) * 2 - 1;
      positions.push(u * (W / 2), height(u, v), v * (D / 2));
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const p = j * (n + 1) + i;
      indices.push(p, p + 1, p + n + 2, p, p + n + 2, p + n + 1);
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/** A camera aimed at the origin from `distance` metres back. */
export const camera = (distance, height = 6) => ({
  eye: [0, height, -distance],
  target: [0, 0, 0],
  fovDeg: 68,
  width: 1600,
  height: 900,
  near: 0.05,
  far: 4200
});
