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
  reach: 420,
  maxLevels: 8,
  skirtDepth: 0.4,
};

export interface ClipmapOptions {
  /** Where the viewer is. Levels are snapped to their own cell, so this moves smoothly. */
  readonly centre: readonly [number, number];
  readonly bounds: Rect;
  readonly cuts?: readonly Cut[];
  readonly config?: ClipmapConfig;
  /** Height at a world position. Usually `createRelief(world)`, plus ripples. */
  readonly height: (x: number, z: number) => number;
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
        const mx = (x0 + x1) / 2;
        const mz = (z0 + z1) / 2;
        // The inner quarter of every level but the first is drawn by the level
        // below it. Dropping it is what keeps the cost bounded.
        if (index > 0 && Math.abs(mx - cx) < half / 2 && Math.abs(mz - cz) < half / 2) continue;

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

        const base = positions.length / 3;
        for (const [px, pz] of [[qx0, qz0], [qx1, qz0], [qx0, qz1], [qx1, qz1]] as const) {
          positions.push(px, height(px, pz), pz);
          uvs.push(px, pz);
        }
        indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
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
