/**
 * A clipmap over a rectangular plateau.
 *
 * The ground is one tensor-product grid today, so refining it anywhere refines
 * it everywhere: adding half-metre lines around the camp cuts the whole
 * 800 x 120 m plateau, 1,600 x 240 cells, and two capture runs died proving it.
 * A clipmap fixes that by spending vertices where the viewer is instead of
 * uniformly.
 *
 * Each level is a fixed grid of the same side, twice the cell of the level
 * inside it, with its inner quarter dropped because the level below covers it.
 * Cost is levels x side^2, independent of how large the plateau is, and each
 * level is one buffer, so the ground is one draw call per level rather than one
 * per cell.
 *
 * Every level is clipped to the plateau and to the cuts, so the surface the
 * clipmap draws is the ground the plateau actually has, not a rectangle that
 * happens to overhang it.
 */

import { fbm } from "./noise.js";
import type { Cut } from "./relief.js";

export interface ClipmapConfig {
  /** Cell size of the innermost level, in metres. */
  readonly cell: number;
  /** Vertices per side of every level. Odd, so a level has a centre vertex. */
  readonly side: number;
  /** Metres from the viewer the outermost level must reach. */
  readonly reach: number;
  /** Hard cap on levels, so a bad reach cannot build forever. */
  readonly maxLevels?: number;
  /** How far the outer rim is dropped, to hide the join with what is beyond. */
  readonly skirtDepth?: number;
}

export const DEFAULT_CLIPMAP: ClipmapConfig = {
  cell: 0.15,
  side: 65,
  reach: 900,
  maxLevels: 9,
  skirtDepth: 0.4,
};

export interface ClipmapOptions {
  /** Where the viewer is. Levels are snapped to their own cell, so this moves smoothly. */
  readonly centre: readonly [number, number];
  readonly bounds: Rect;
  readonly cuts?: readonly Cut[];
  readonly config?: ClipmapConfig;
  /** Height at a world position. Usually `createRelief(world)`, plus ripples. */
  readonly height: (x: number, z: number, cell?: number) => number;
}

export interface Rect {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
}

export interface LevelGeometry {
  readonly level: number;
  readonly cell: number;
  /** Vertex positions, xyz, in world metres. */
  readonly positions: Float32Array;
  /** World-metre UVs, so texture space is continuous across levels and cells. */
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly quads: number;
}

const snap = (value: number, cell: number): number => Math.round(value / cell) * cell;

/** Cell size and span of every level, innermost first. */
export const levelLayout = (config: ClipmapConfig): { cell: number; span: number }[] => {
  const levels: { cell: number; span: number }[] = [];
  const max = config.maxLevels ?? 8;
  let cell = config.cell;
  for (let level = 0; level < max; level += 1) {
    levels.push({ cell, span: (config.side - 1) * cell });
    if (((config.side - 1) * cell) / 2 >= config.reach) break;
    cell *= 2;
  }
  return levels;
};

/**
 * One level, on its own.
 *
 * A clipmap that is re-centred has to rebuild the level whose snap moved and
 * nothing else, so the cost of following the viewer is one level per update
 * rather than the whole surface. This is that one level.
 */
export const buildClipmapLevel = (options: ClipmapOptions, level: number): LevelGeometry | null => {
  const config = options.config ?? DEFAULT_CLIPMAP;
  const layout = levelLayout(config);
  const spec = layout[level];
  if (spec === undefined) return null;
  return buildLevel(options, config, level, spec.cell, spec.span);
};

/**
 * One buffer per level. Empty levels are still returned, so a caller can map
 * level index to draw call without guessing.
 */
export const buildClipmap = (options: ClipmapOptions): LevelGeometry[] => {
  const config = options.config ?? DEFAULT_CLIPMAP;
  const layout = levelLayout(config);
  const out: LevelGeometry[] = [];
  for (const [index, { cell, span }] of layout.entries()) {
    const geometry = buildLevel(options, config, index, cell, span);
    if (geometry !== null) out.push(geometry);
  }
  return out;
};

/**
 * How far the ground's uv is pushed sideways, and over what distance.
 *
 * The tile repeats every 1.2 m, and a period the eye can name is a period the eye
 * will find: neighbouring tiles arrive in the same phase, so the pattern lines up
 * across them and the plateau reads as wallpaper however good the sand inside the
 * tile is. Shrinking the tile is the obvious answer and the wrong one - the
 * features inside it shrink with it, so the ripple that gives sand its character
 * mips away a quarter of the distance out.
 *
 * So the tile stays 1.2 m and the uv is displaced by a noise field that varies
 * over twelve metres: two tiles a metre apart no longer arrive in the same phase,
 * and the period stops being findable without anything inside the tile changing.
 *
 * Amplitude and distance are a pair, not two numbers. A displacement of `a`
 * metres over a field of `F` metres is a local stretch of `a * 2pi / F` and moves
 * the phase by that much again over one tile. At 0.18 over twelve metres that is
 * 0.09 and 11% of a tile: the frame showed the ripple unmoved and the rhythm
 * intact, because a phase that moves an eighth of a tile per tile is still a
 * phase. Five metres at 0.24 is 0.30 of stretch and 36% of a tile, which is where
 * the crests in the frame start branching and merging instead of running parallel.
 *
 * Both are in world metres, because the uv this displaces is in world metres. The
 * displacement is a function of the world point, so two quads that share an edge
 * agree about it along the edge.
 */
export const GROUND_UV_WARP_METRES = 5;
export const GROUND_UV_WARP_AMPLITUDE = 0.24;

/** The uv displacement at a world point. Two seeds, so u and v do not move together. */
export const groundUvWarp = (x: number, z: number): readonly [number, number] => [
  (fbm(x / GROUND_UV_WARP_METRES, z / GROUND_UV_WARP_METRES, 2, 2, 41.7) - 0.5) * 2 * GROUND_UV_WARP_AMPLITUDE,
  (fbm(x / GROUND_UV_WARP_METRES + 17.3, z / GROUND_UV_WARP_METRES - 9.1, 2, 2, 73.9) - 0.5) * 2 * GROUND_UV_WARP_AMPLITUDE,
];

const buildLevel = (
  options: ClipmapOptions,
  config: ClipmapConfig,
  index: number,
  cell: number,
  span: number,
): LevelGeometry | null => {
  const cuts = options.cuts ?? [];
  const height = options.height;
  {
    const half = span / 2;
    const cx = snap(options.centre[0], cell);
    const cz = snap(options.centre[1], cell);
    // The hole this level has to leave for the one below it. It is the finer
    // level's own square, snapped to the finer grid, not a fraction of this
    // one: two levels that each take "my inner quarter" out of their own snap
    // do not nest, because their snaps are on different grids. The gap between
    // them is up to a cell of the finer level wide, it runs right round every
    // boundary, and it is a hole in the ground that no test noticed.
    const finer = index > 0 ? levelLayout(config)[index - 1] : undefined;
    const fx = finer === undefined ? 0 : snap(options.centre[0], finer.cell);
    const fz = finer === undefined ? 0 : snap(options.centre[1], finer.cell);
    const fh = finer === undefined ? 0 : finer.span / 2;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i < config.side - 1; i += 1) {
      const x0 = cx - half + i * cell;
      const x1 = x0 + cell;
      if (x1 <= options.bounds.x0 || x0 >= options.bounds.x1) continue;
      for (let j = 0; j < config.side - 1; j += 1) {
        const z0 = cz - half + j * cell;
        const z1 = z0 + cell;
        if (z1 <= options.bounds.z0 || z0 >= options.bounds.z1) continue;
        // Clipped, not dropped: a cell that straddles the plateau edge keeps the
        // part inside it and puts its outer vertices exactly on the boundary, so
        // the surface meets the far ground at the line it is supposed to meet it
        // and no vertex ever stands outside the ground the plateau has.
        const qx0 = Math.max(x0, options.bounds.x0);
        const qx1 = Math.min(x1, options.bounds.x1);
        const qz0 = Math.max(z0, options.bounds.z0);
        const qz1 = Math.min(z1, options.bounds.z1);
        if (qx1 - qx0 <= 1e-9 || qz1 - qz0 <= 1e-9) continue;

        // A cut is a hole in the ground: the pit and the trench are not drawn
        // over, or the excavation disappears under a lid. A cell that merely
        // touches a cut is dropped too, so no sliver of ground can bridge it.
        if (cuts.some((cut) => qx1 > cut.x0 && qx0 < cut.x1 && qz1 > cut.z0 && qz0 < cut.z1)) continue;

        // And again against the hole the level below draws. Not by shrinking the
        // cell to one side of the hole: a cell that crosses the hole's edge has
        // ground to keep on the far side of it, and a cell on a corner of the
        // hole has ground to keep on two. The difference of two rectangles is up
        // to four rectangles, so each of those is emitted as its own quad. That
        // is what makes the two levels meet exactly: no seam of nothing between
        // them, and no two surfaces fighting over the same pixels.
        const emit = (rx0: number, rz0: number, rx1: number, rz1: number): void => {
          if (rx1 - rx0 <= 1e-9 || rz1 - rz0 <= 1e-9) return;
          const base = positions.length / 3;
          for (const [px, pz] of [[rx0, rz0], [rx1, rz0], [rx0, rz1], [rx1, rz1]] as const) {
            positions.push(px, height(px, pz, cell), pz);
            // Displaced, not resized: the tile is still 1.2 m and the ripple
            // inside it is still 13 cm. See groundUvWarp.
            const [warpU, warpV] = groundUvWarp(px, pz);
            uvs.push(px + warpU, pz + warpV);
          }
          indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
        };

        if (finer === undefined) {
          emit(qx0, qz0, qx1, qz1);
        } else {
          const hl = fx - fh;
          const hr = fx + fh;
          const hb = fz - fh;
          const ht = fz + fh;
          if (qx1 <= hl || qx0 >= hr || qz1 <= hb || qz0 >= ht) {
            emit(qx0, qz0, qx1, qz1);
          } else {
            const midZ0 = Math.max(qz0, hb);
            const midZ1 = Math.min(qz1, ht);
            if (qz0 < hb) emit(qx0, qz0, qx1, hb);
            if (qz1 > ht) emit(qx0, ht, qx1, qz1);
            if (qx0 < hl) emit(qx0, midZ0, hl, midZ1);
            if (qx1 > hr) emit(hr, midZ0, qx1, midZ1);
          }
        }
      }
    }

    // The rim, dropped. `skirtDepth` was in this config from the start and was
    // never built, so every level boundary was an open edge: the level inside
    // and the level outside share a line in plan but not a grid, so their edge
    // vertices sit at different places and the two surfaces are different
    // polylines between them. What opens along that line is a sliver of
    // nothing, all the way round every boundary, and it shows whatever is
    // behind the ground - the clear colour on a dark surface, as a thin bright
    // line.
    //
    // A wall hanging from the level's own rim closes it without touching the
    // surface: it is below the ground, it is `skirtDepth` tall, and the level
    // outside covers its top. It is built on the level's own grid so it follows
    // the same polyline as the edge it hangs from, and it is drawn from both
    // sides because which side faces the viewer depends on which way the sliver
    // leans at that point.
    const skirt = config.skirtDepth ?? 0;
    if (skirt > 0) {
      const rimX0 = cx - half;
      const rimX1 = cx + half;
      const rimZ0 = cz - half;
      const rimZ1 = cz + half;
      const edges: [number, number, number, number][] = [];
      for (let i = 0; i < config.side - 1; i += 1) {
        const a = rimX0 + i * cell;
        const b = a + cell;
        const c = rimZ0 + i * cell;
        const d = c + cell;
        edges.push([a, rimZ0, b, rimZ0], [a, rimZ1, b, rimZ1], [rimX0, c, rimX0, d], [rimX1, c, rimX1, d]);
      }
      for (const [ex0, ez0, ex1, ez1] of edges) {
        // Only a seam between two clipmap levels is a seam this closes, and that
        // only exists inside the plateau. A rim that reaches the plateau edge is
        // the join with the far ground, which is drawn to meet it at zero height
        // and must keep doing so - a wall there would stand below a join that
        // does not crack, and the tests hold both ends of that contract.
        const inside = (x: number, z: number): boolean =>
          x > options.bounds.x0 + 1e-9 && x < options.bounds.x1 - 1e-9
          && z > options.bounds.z0 + 1e-9 && z < options.bounds.z1 - 1e-9;
        if (!inside(ex0, ez0) || !inside(ex1, ez1)) continue;
        // A cut is a hole in the ground: a wall inside one stands in the pit.
        const mx = (ex0 + ex1) / 2;
        const mz = (ez0 + ez1) / 2;
        if (cuts.some((cut) =>
          (mx > cut.x0 && mx < cut.x1 && mz > cut.z0 && mz < cut.z1)
          || (ex0 > cut.x0 && ex0 < cut.x1 && ez0 > cut.z0 && ez0 < cut.z1)
          || (ex1 > cut.x0 && ex1 < cut.x1 && ez1 > cut.z0 && ez1 < cut.z1))) continue;
        const h0 = height(ex0, ez0, cell);
        const h1 = height(ex1, ez1, cell);
        const base = positions.length / 3;
        positions.push(ex0, h0, ez0, ex1, h1, ez1, ex0, h0 - skirt, ez0, ex1, h1 - skirt, ez1);
        // The skirt is the same surface's grain hanging below the rim, so it is
        // displaced by the same field: a wall that sampled the undisplaced uv
        // would restart the pattern along the edge it hangs from.
        const [skirtWarpU0, skirtWarpV0] = groundUvWarp(ex0, ez0);
        const [skirtWarpU1, skirtWarpV1] = groundUvWarp(ex1, ez1);
        uvs.push(
          ex0 + skirtWarpU0, ez0 + skirtWarpV0,
          ex1 + skirtWarpU1, ez1 + skirtWarpV1,
          ex0 + skirtWarpU0, ez0 + skirtWarpV0,
          ex1 + skirtWarpU1, ez1 + skirtWarpV1,
        );
        indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
        indices.push(base + 2, base + 1, base, base + 2, base + 3, base + 1);
      }
    }

    return {
      level: index,
      cell,
      positions: new Float32Array(positions),
      uvs: new Float32Array(uvs),
      indices: new Uint32Array(indices),
      quads: indices.length / 6,
    };
  }
};

export interface ClipmapStats {
  readonly levels: number;
  readonly drawCalls: number;
  readonly quads: number;
  readonly triangles: number;
  readonly vertices: number;
}

export const clipmapStats = (levels: readonly LevelGeometry[]): ClipmapStats => {
  let quads = 0;
  let vertices = 0;
  for (const level of levels) {
    quads += level.quads;
    vertices += level.positions.length / 3;
  }
  return { levels: levels.length, drawCalls: levels.length, quads, triangles: quads * 2, vertices };
};

/**
 * Which levels a moving viewer has invalidated, and where each one sits.
 *
 * A clipmap follows the viewer by snapping each level to its own cell grid.
 * Snapping every level on every cell crossing would rebuild the whole surface
 * thirty-three times a second at walking pace — the hitch would land exactly
 * when someone sprints — so this tracks the snap per level and reports at most
 * one level to rebuild per update.
 *
 * There is deliberately no translation between rebuilds. The geometry is built
 * at the snap, so the snap is already where it is drawn; translating a mesh
 * that is already on the grid moves the ground with the viewer instead of
 * leaving it where it is. At the outer levels the remainder is up to half a
 * 19.2 m cell, so the far ground slid 9.6 m and the plateau's edge was drawn
 * 7.2 m out over the far field — a seam that moved as the player walked. The
 * sub-cell remainder belongs to the snap, not to the mesh.
 */
export interface LevelPlacement {
  readonly level: number;
  readonly cell: number;
  /** World position this level's geometry was last built at. */
  readonly snapX: number;
  readonly snapZ: number;
}

export interface RecentreResult {
  /** Level to rebuild, or -1 when every level is already where it belongs. */
  readonly rebuild: number;
  /** Every level whose snap moved, innermost first. */
  readonly dirty: readonly number[];
  readonly placements: readonly LevelPlacement[];
}

const snapTo = (value: number, cell: number): number => Math.round(value / cell) * cell;

export const placeLevels = (
  config: ClipmapConfig,
  centre: readonly [number, number],
  previous: readonly LevelPlacement[] = [],
): RecentreResult => {
  const layout = levelLayout(config);
  const placements: LevelPlacement[] = [];
  let rebuild = -1;
  const dirty: number[] = [];
  for (const [index, { cell }] of layout.entries()) {
    const snapX = snapTo(centre[0], cell);
    const snapZ = snapTo(centre[1], cell);
    const before = previous[index];
    placements.push({ level: index, cell, snapX, snapZ });
    // The innermost level goes stale first and is the one the player is
    // standing on, so it wins the single rebuild this update is allowed.
    if (before !== undefined && (before.snapX !== snapX || before.snapZ !== snapZ)) {
      dirty.push(index);
      if (rebuild === -1) rebuild = index;
    }
  }
  return { rebuild, dirty, placements };
};
