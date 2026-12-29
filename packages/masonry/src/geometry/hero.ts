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
import {
  MeshBuilder,
  projectionOf,
  smoothNormals,
  type FaceSpec,
  type MeshData,
  type UvProjection,
  type Vec3,
} from "./mesh.js";
import { blockFaces, type BlockParams, type BlockSurface } from "./block.js";

export interface HeroParams extends BlockParams {
  /** Names the erosion: the same seed erodes the same block every run. */
  readonly seed: number;
  /** Target edge length of the subdivision, in metres. */
  readonly edge?: number;
  /** Keeps two blocks' faces apart when several are merged into one group. */
  readonly groupPrefix?: string;
  /**
   * Width of the arris bevel on the exposed face's four edges, in metres. The
   * spec asks for 3-8 mm as geometry on the hero pieces, on the edges that catch
   * light rather than on all twelve: the arrises of the face the player sees.
   */
  readonly bevel?: number;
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
  const displaced = (point: Vec3, damp = 1): Vec3 => {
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
    // Erosion follows the sky. An up-facing bed takes the rain, the sand and the
    // sun; a dressed face that stands near vertical takes least of it, which is
    // why a casing face keeps its arris while the bed above it goes to sand. The
    // squared up-component is what makes a battered face (normal 0.62 up) erode
    // at about half what a horizontal one does.
    const up = Math.max(0, unit[1]);
    const sky = 0.3 + 0.7 * up * up;
    const ceiling = 0.75 * surface.amplitudeM;
    const push = Math.max(-ceiling, Math.min(ceiling, amount - salt)) * damp * sky;
    return [
      point[0] + unit[0] * push,
      point[1] + unit[1] * push,
      point[2] + unit[2] * push,
    ];
  };

  const builder = new MeshBuilder(surface.uvTileM, surface.amplitudeM, [surface.texture]);
  const material = builder.material(surface.texture);
  /**
   * One sub-rectangle of a face, in the face's own (s, t), with an optional extra
   * push along the face normal on one edge. That push is the bevel: the outer
   * edge stays on the silhouette and the inner edge goes back by the bevel width,
   * so the strip between them is a chamfer that catches a raking light.
   */
  const emit = (
    grid: Grid,
    projection: UvProjection,
    key: string,
    rect: { s0: number; s1: number; t0: number; t1: number },
    inner: { edge: "s0" | "s1" | "t0" | "t1" | "none"; push: number },
    damping?: (s: number, t: number) => number,
  ): void => {
    const across = Math.max(1, Math.round((rect.s1 - rect.s0) * grid.across));
    const up = Math.max(1, Math.round((rect.t1 - rect.t0) * grid.up));
    const back = (s: number, t: number, s0: number, s1: number, t0: number, t1: number): Vec3 => {
      const base = displaced(pointOn(grid, s, t), damping === undefined ? 1 : damping(s, t));
      if (inner.edge === "none") return base;
      const along =
        inner.edge === "t0" ? (t - t0) / (t1 - t0)
        : inner.edge === "t1" ? (t1 - t) / (t1 - t0)
        : inner.edge === "s0" ? (s - s0) / (s1 - s0)
        : (s1 - s) / (s1 - s0);
      if (!(along > 0)) return base;
      const raw = normals.get(keyOf(pointOn(grid, s, t))) ?? [0, 1, 0];
      const length = Math.hypot(raw[0], raw[1], raw[2]) || 1;
      return [
        base[0] - (raw[0] / length) * inner.push * along,
        base[1] - (raw[1] / length) * inner.push * along,
        base[2] - (raw[2] / length) * inner.push * along,
      ];
    };
    for (let i = 0; i < across; i += 1) {
      for (let j = 0; j < up; j += 1) {
        const s0 = rect.s0 + ((rect.s1 - rect.s0) * i) / across;
        const s1 = rect.s0 + ((rect.s1 - rect.s0) * (i + 1)) / across;
        const t0 = rect.t0 + ((rect.t1 - rect.t0) * j) / up;
        const t1 = rect.t0 + ((rect.t1 - rect.t0) * (j + 1)) / up;
        builder.addFace(
          {
            name: grid.face,
            tag: "plain",
            corners: [
              back(s0, t0, rect.s0, rect.s1, rect.t0, rect.t1),
              back(s1, t0, rect.s0, rect.s1, rect.t0, rect.t1),
              back(s1, t1, rect.s0, rect.s1, rect.t0, rect.t1),
              back(s0, t1, rect.s0, rect.s1, rect.t0, rect.t1),
            ],
          },
          material,
          surface.tint,
          undefined,
          key,
          projection,
        );
      }
    }
  };

  for (const grid of grids) {
    // One projection for the whole face: a per-quad projection would restart the
    // UVs at every 0.30 m cell, so the face would carry a 0.30 m tile whatever
    // the texture's own size is.
    const projection: UvProjection = projectionOf({
      name: grid.face,
      tag: "plain",
      corners: grid.corners,
    });
    const key = `${params.groupPrefix ?? "block"}:${grid.face}`;
    const bevel = grid.face === "front" ? (params.bevel ?? 0) : 0;

    if (bevel <= 0) {
      emit(grid, projection, key, { s0: 0, s1: 1, t0: 0, t1: 1 }, { edge: "none", push: 0 });
      continue;
    }

    // The face beside an arris keeps the edge too. Without this the chamfer's
    // outer ring erodes and its inner ring does not, and an 8 mm strip becomes
    // anything between 6 and 90 mm wide along its length: the chamfer is only as
    // wide as the calmest of the two rings it is ruled between.
    const shared: Record<string, "s0" | "s1" | "t0" | "t1"> = {
      top: "t0",
      bottom: "t1",
      left: "s1",
      right: "s0",
    };
    const edge = shared[grid.face];
    const dampEdge = (s: number, t: number): number => {
      if (edge === undefined) return 1;
      const nearest =
        edge === "s0" ? s * acrossLength
        : edge === "s1" ? (1 - s) * acrossLength
        : edge === "t0" ? t * upLength
        : (1 - t) * upLength;
      return Math.max(0, Math.min(1, (nearest - 0.02) / 0.05));
    };

    const [a, b, , d] = grid.corners;
    const acrossLength = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const upLength = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    const bs = Math.min(0.45, bevel / acrossLength);
    const bt = Math.min(0.45, bevel / upLength);
    // The arris keeps its edge: no erosion within 2 cm of the face's boundary,
    // ramping to the full displacement by 7 cm in. A dressed edge holds longer
    // than the face behind it, and an 8 mm chamfer cannot read inside a 45 mm bump.
    const dampFront = (s: number, t: number): number => {
      const nearest = Math.min(Math.min(s, 1 - s) * acrossLength, Math.min(t, 1 - t) * upLength);
      return Math.max(0, Math.min(1, (nearest - 0.02) / 0.05));
    };
    emit(grid, projection, key, { s0: bs, s1: 1 - bs, t0: bt, t1: 1 - bt }, { edge: "none", push: 0 }, dampFront);
  }

  // The four faces beside the exposed one keep their shared edge calm as well.
  for (const grid of grids) {
    if (grid.face === "front" || (params.bevel ?? 0) <= 0) continue;
    const projection = projectionOf({ name: grid.face, tag: "plain", corners: grid.corners });
    const key = `${params.groupPrefix ?? "block"}:${grid.face}`;
    const shared: Record<string, "s0" | "s1" | "t0" | "t1"> = { top: "t0", bottom: "t1", left: "s1", right: "s0" };
    const edge = shared[grid.face];
    if (edge === undefined) continue;
    const [ga, gb, , gd] = grid.corners;
    const acrossLength = Math.hypot(gb[0] - ga[0], gb[1] - ga[1], gb[2] - ga[2]);
    const upLength = Math.hypot(gd[0] - ga[0], gd[1] - ga[1], gd[2] - ga[2]);
    const dampEdge = (s: number, t: number): number => {
      const nearest =
        edge === "s0" ? s * acrossLength
        : edge === "s1" ? (1 - s) * acrossLength
        : edge === "t0" ? t * upLength
        : (1 - t) * upLength;
      return Math.max(0, Math.min(1, (nearest - 0.02) / 0.05));
    };
    emit(grid, projection, key, { s0: 0, s1: 1, t0: 0, t1: 1 }, { edge: "none", push: 0 }, dampEdge);
  }

  /*
   * The arris bevel, as a chamfer rather than as a slot.
   *
   * A chamfer replaces the edge: its two edges lie on the two faces that met
   * there, each inset by the width along its own plane, and the strip between
   * them is a plane with a normal of its own. A strip that runs from the
   * silhouette to a face inset behind it is a groove at any width, and that is
   * what the first version of this built.
   */
  const frontGrid = grids.find((entry) => entry.face === "front");
  const bevelWidth = params.bevel ?? 0;
  if (frontGrid !== undefined && bevelWidth > 0) {
    const [fa, fb, , fd] = frontGrid.corners;
    const frontAcross = Math.hypot(fb[0] - fa[0], fb[1] - fa[1], fb[2] - fa[2]);
    const frontUp = Math.hypot(fd[0] - fa[0], fd[1] - fa[1], fd[2] - fa[2]);
    const frontBs = Math.min(0.45, bevelWidth / frontAcross);
    const frontBt = Math.min(0.45, bevelWidth / frontUp);
    const frontProjection = projectionOf({ name: "front", tag: "plain", corners: frontGrid.corners });
    const frontKey = `${params.groupPrefix ?? "block"}:front`;
    // The strips get their own group so smoothNormals does not average them with
    // the face: a chamfer whose normal is blended into the face beside it is a
    // rounded edge, and the point of a chamfer is that it has a normal of its own.
    // The verifier reports this group's UVs, and it is the one group it should
    // not: a strip is a ring, not a face, so its UV extent measures the face it
    // was projected from while its geometry measures the band. The UVs are right
    // and the check's assumption is wrong for this shape.
    const bevelKey = `${params.groupPrefix ?? "block"}:front:bevel`;
    const segments = Math.max(2, frontGrid.across);

    // The rings are damped like the faces they sit on, or the chamfer's width is
    // whatever the two erosions leave between them: at 8 mm against a 45 mm
    // displacement that is 6 mm to 90 mm along one edge.
    const calm = (nearest: (s: number, t: number) => number) => (s: number, t: number): number =>
      Math.max(0, Math.min(1, (nearest(s, t) - 0.02) / 0.05));

    const ring = (grid: Grid, edge: "s0" | "s1" | "t0" | "t1", offset: number, damp?: (s: number, t: number) => number): Vec3[] => {
      const points: Vec3[] = [];
      for (let index = 0; index <= segments; index += 1) {
        const u = index / segments;
        const s = edge === "s0" ? offset : edge === "s1" ? 1 - offset : u;
        const t = edge === "t0" ? offset : edge === "t1" ? 1 - offset : u;
        points.push(displaced(pointOn(grid, s, t), damp === undefined ? 1 : damp(s, t)));
      }
      return points;
    };

    const frontDamp = calm((s, t) => Math.min(Math.min(s, 1 - s) * frontAcross, Math.min(t, 1 - t) * frontUp));
    const frontRings: Record<"top" | "bottom" | "left" | "right", Vec3[]> = {
      top: ring(frontGrid, "t1", frontBt, frontDamp),
      bottom: ring(frontGrid, "t0", frontBt, frontDamp),
      left: ring(frontGrid, "s0", frontBs, frontDamp),
      right: ring(frontGrid, "s1", frontBs, frontDamp),
    };

    const partners: readonly { face: FaceName; side: "top" | "bottom" | "left" | "right"; edge: "s0" | "s1" | "t0" | "t1" }[] = [
      { face: "top", side: "top", edge: "t0" },
      { face: "bottom", side: "bottom", edge: "t1" },
      { face: "left", side: "left", edge: "s1" },
      { face: "right", side: "right", edge: "s0" },
    ];

    for (const partner of partners) {
      const grid = grids.find((entry) => entry.face === partner.face);
      if (grid === undefined) continue;
      const [pa, pb, , pd] = grid.corners;
      const acrossLength = Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]);
      const upLength = Math.hypot(pd[0] - pa[0], pd[1] - pa[1], pd[2] - pa[2]);
      const along =
        partner.edge === "s0" || partner.edge === "s1"
          ? Math.min(0.45, bevelWidth / acrossLength)
          : Math.min(0.45, bevelWidth / upLength);
      const partnerDamp = calm((s, t) => {
        const across = partner.edge === "s0" ? s * acrossLength : partner.edge === "s1" ? (1 - s) * acrossLength : Infinity;
        const up = partner.edge === "t0" ? t * upLength : partner.edge === "t1" ? (1 - t) * upLength : Infinity;
        return Math.min(across, up);
      });
      const partnerRing = ring(grid, partner.edge, along, partnerDamp);

      for (let index = 0; index < segments; index += 1) {
        const a0 = frontRings[partner.side][index] as Vec3;
        const a1 = frontRings[partner.side][index + 1] as Vec3;
        const b0 = partnerRing[index] as Vec3;
        const b1 = partnerRing[index + 1] as Vec3;
        const flip = partner.side === "left" || partner.side === "bottom";
        const corners = (flip ? [a0, b0, b1, a1] : [a1, b1, b0, a0]) as unknown as readonly [Vec3, Vec3, Vec3, Vec3];
        builder.addFace({ name: "front", tag: "strip", corners }, material, surface.tint, undefined, bevelKey, frontProjection);
      }
    }
  }
  // A displaced face shades as a surface, not as its triangulation: the quads
  // each carry their own plane normal until this averages them at every shared
  // position, and without it the erosion renders as facets.
  return smoothNormals(builder.build());
};

const normalOf = (face: FaceSpec): Vec3 => {
  const [a, b, c] = face.corners;
  const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
};
