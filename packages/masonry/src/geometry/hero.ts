/**
 * The hero block: the same solid, subdivided and eroded so it reads as stone.
 *
 * Twelve triangles is the right answer for a block seen at ten metres and the
 * wrong answer for the one the player walks up to. The difference is not
 * texture: it is that the surface is not a plane. Displacement of 2 to 6 cm, an
 * arris that has gone soft, and a salt band lifted out at the foot are what make
 * a wall read as dug rather than placed.
 *
 * The erosion is bounded by the mesh's own amplitude, so the same number that
 * lets the planarity check pass is the number the displacement respects. A hero
 * face is still a plain face; it is a plain face that is 4 cm off its plane and
 * says so.
 *
 * Vertices on an edge or a corner are displaced along the average of the face
 * normals that meet there, not along each face's own normal. Displacing per face
 * would pull a shared edge apart along two directions and open the block at
 * every arris, which is the classic way a subdivided cube stops being a cube.
 */
import type { FaceName } from "../channels.js";
import { MeshBuilder, projectionOf, type FaceSpec, type MeshData, type UvProjection, type Vec3 } from "./mesh.js";
import { blockFaces, type BlockParams, type BlockSurface } from "./block.js";

export interface HeroParams extends BlockParams {
  /** Names the erosion: the same seed erodes the same block every run. */
  readonly seed: number;
  /** Target edge length of the subdivision, in metres. */
  readonly edge?: number;
  /** Keeps two blocks' faces apart when several are merged into one group. */
  readonly groupPrefix?: string;
}

/** 0.30 m is the spec's subdivision: fine enough to carry a 2 cm bump, coarse enough to stay cheap. */
export const HERO_EDGE = 0.3;

const hash = (x: number, y: number, z: number, seed: number): number => {
  let h = seed ^ 0x9e3779b9;
  h = Math.imul(h ^ Math.round(x * 1000), 0x85ebca6b);
  h = Math.imul(h ^ Math.round(y * 1000), 0xc2b2ae35);
  h = Math.imul(h ^ Math.round(z * 1000), 0x27d4eb2f);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
};

const segments = (extent: number, edge: number): number => Math.max(1, Math.round(extent / edge));

interface Grid {
  readonly face: FaceName;
  readonly corners: readonly [Vec3, Vec3, Vec3, Vec3];
  readonly across: number;
  readonly up: number;
}

/** Bilinear point on a face's quad, in its own (s, t) parameterisation. */
const pointOn = (grid: Grid, s: number, t: number): Vec3 => {
  const [a, b, c, d] = grid.corners;
  const top: Vec3 = [
    a[0] + (b[0] - a[0]) * s,
    a[1] + (b[1] - a[1]) * s,
    a[2] + (b[2] - a[2]) * s,
  ];
  const bottom: Vec3 = [
    d[0] + (c[0] - d[0]) * s,
    d[1] + (c[1] - d[1]) * s,
    d[2] + (c[2] - d[2]) * s,
  ];
  return [top[0] + (bottom[0] - top[0]) * t, top[1] + (bottom[1] - top[1]) * t, top[2] + (bottom[2] - top[2]) * t];
};

const keyOf = (point: Vec3): string =>
  `${Math.round(point[0] * 10000)}:${Math.round(point[1] * 10000)}:${Math.round(point[2] * 10000)}`;

/**
 * One block, subdivided to `edge` and eroded inside its amplitude.
 *
 * The salt band is the bottom of the block: 12 to 35 cm up, the stone has lost
 * up to 3 cm to salt lifted out of it, which is why the foot of an excavated
 * block is undercut and the head of it is not.
 */
export const heroBlockMesh = (params: HeroParams, surface: BlockSurface): MeshData => {
  const edge = params.edge ?? HERO_EDGE;
  const faces = blockFaces(params);

  const grids: Grid[] = faces.map((face) => {
    const [a, b, , d] = face.corners;
    const acrossLength = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const upLength = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    return {
      face: face.name,
      corners: face.corners,
      across: segments(acrossLength, edge),
      up: segments(upLength, edge),
    };
  });

  // Average the face normals meeting at each unique position, so a shared edge
  // moves as one point rather than two.
  const normals = new Map<string, Vec3>();
  const accumulate = (point: Vec3, normal: Vec3): void => {
    const key = keyOf(point);
    const existing = normals.get(key);
    normals.set(key, existing === undefined ? normal : [existing[0] + normal[0], existing[1] + normal[1], existing[2] + normal[2]]);
  };
  for (const grid of grids) {
    const plane = faces.find((face) => face.name === grid.face)!;
    const normal = normalOf(plane);
    for (let i = 0; i <= grid.across; i += 1) {
      for (let j = 0; j <= grid.up; j += 1) {
        accumulate(pointOn(grid, i / grid.across, j / grid.up), normal);
      }
    }
  }

  const height = params.height;
  const displaced = (point: Vec3): Vec3 => {
    const raw = normals.get(keyOf(point)) ?? [0, 1, 0];
    const length = Math.hypot(raw[0], raw[1], raw[2]) || 1;
    const unit: Vec3 = [raw[0] / length, raw[1] / length, raw[2] / length];
    const unit01 = hash(point[0], point[1], point[2], params.seed);
    // 2 to 6 cm, outward or inward: the amplitude is the ceiling, never a target.
    const amount = (0.02 + 0.04 * unit01) * (hash(point[2], point[0], point[1], params.seed + 7) < 0.5 ? -1 : 1);
    const salt = point[1] < height * 0.24 ? Math.min(0.03, (height * 0.24 - point[1]) / (height * 0.24) * 0.03) : 0;
    // Three quarters of the amplitude, so the displacement plus the tilt it puts
    // into the fitted plane still lands inside the number the check allows. One
    // number does two jobs: it bounds the erosion and it is the tolerance.
    const ceiling = 0.75 * surface.amplitudeM;
    const push = Math.max(-ceiling, Math.min(ceiling, amount - salt));
    return [
      point[0] + unit[0] * push,
      point[1] + unit[1] * push,
      point[2] + unit[2] * push,
    ];
  };

  const builder = new MeshBuilder(surface.uvTileM, surface.amplitudeM, [surface.texture]);
  const material = builder.material(surface.texture);
  for (const grid of grids) {
    // One projection for the whole face: a per-quad projection would restart the
    // UVs at every 0.30 m cell, so the face would carry a 0.30 m tile whatever
    // the texture's own size is.
    const projection: UvProjection = projectionOf({
      name: grid.face,
      tag: "plain",
      corners: grid.corners,
    });
    for (let i = 0; i < grid.across; i += 1) {
      for (let j = 0; j < grid.up; j += 1) {
        const s0 = i / grid.across;
        const s1 = (i + 1) / grid.across;
        const t0 = j / grid.up;
        const t1 = (j + 1) / grid.up;
        const quad: FaceSpec = {
          name: grid.face,
          tag: "plain",
          corners: [
            displaced(pointOn(grid, s0, t0)),
            displaced(pointOn(grid, s1, t0)),
            displaced(pointOn(grid, s1, t1)),
            displaced(pointOn(grid, s0, t1)),
          ],
        };
        // One group per face of the block: the subdivision is how the face is
        // drawn, not how many faces there are, and the checker measures a face.
        const key = `${params.groupPrefix ?? "block"}:${grid.face}`;
        builder.addFace(quad, material, surface.tint, undefined, key, projection);
      }
    }
  }
  return builder.build();
};

const normalOf = (face: FaceSpec): Vec3 => {
  const [a, b, c] = face.corners;
  const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
};
