/**
 * A wall of bags, merged from the bags.
 *
 * A sandbag is 0.15 m tall and the step height is 0.35 m, so a single bag is a
 * step and correctly not an obstacle. The revetment at the pit's rim is 86 of
 * them in three courses, and it was therefore not an obstacle either: the wall
 * they make was invisible to the collision world because every part of it was
 * individually steppable.
 *
 * The rule is a height field, not a shape test. It never asks "does this look
 * like a wall" — it asks **"is the merged ground here above a step, over an
 * area, made of more than a couple of things"**, which is a question that still
 * has an answer when someone stacks bags somewhere nobody anticipated:
 *
 *  - each prop is rasterised into a plan grid, and a cell takes the **highest
 *    top** of any prop covering it, so three courses of running bond resolve to
 *    one 0.43 m cell instead of three separate 0.15 m bags;
 *  - a cell is a **wall cell** when that top clears the ground under it by two
 *    courses. The ground is sampled per cell rather than taken as one number for
 *    the set: the level has props on the plateau and props two metres down in the
 *    excavation, and a single floor for both makes every plateau prop a wall;
 *  - wall cells are grouped by 4-connectivity, and each region becomes one box;
 *  - a region is a wall only if it has area **and at least three props in it**, so
 *    a trunk lying on the sand is not a wall and neither is a stack of two bags.
 *
 * Column grouping was the obvious alternative and it is wrong for this level: the
 * courses are laid in running bond, each offset half a bag, so grouping by
 * position gives 58 skinny columns of one or two bags and a wall that stops
 * nobody — and a test written by whoever wrote the merge would have agreed with
 * it.
 */
import type { SurfaceType } from "@echo/shared-contracts";
import type { PlacedProp } from "./collision.js";

export interface WallRegion {
  readonly id: string;
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
  readonly surface: SurfaceType;
  /** Grid cells in the region, and how many props contributed to it. */
  readonly cells: number;
  readonly props: number;
}

export interface WallMergeOptions {
  /** The ground under a point, so a cell's height is measured against its own floor. */
  readonly ground: (x: number, z: number) => number;
  /** Plan grid size in metres. A bag is 0.5 x 0.3, so a quarter metre resolves a course. */
  readonly cell?: number;
  /**
   * Merged height that counts as a wall, in metres.
   *
   * Two courses of a 0.13-0.16 m bag: one bag on the ground is a step and stays
   * one, and two stacked bags are no longer a single bag. The threshold is not
   * the step height, because a revetment's top course is a single line of bags
   * with a hand's width between them: at a quarter-metre cell those gaps read as
   * one-course cells and a step-height threshold would break the wall into pieces.
   * The region's box takes its highest cell, so the wall blocks at the height it
   * actually reaches.
   */
  readonly minHeight?: number;
  /** Cells a region needs before it is a wall: eight cells is half a square metre. */
  readonly minCells?: number;
  /** Props a region needs before it is a wall: two bags in a corner are not one. */
  readonly minProps?: number;
  /** The surface a merged wall presents. */
  readonly surface?: SurfaceType;
}

const DEFAULTS = { cell: 0.25, minHeight: 0.24, minCells: 8, minProps: 3 } as const;

interface Box {
  readonly id: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly centreX: number;
  readonly centreZ: number;
  readonly top: number;
}

/** A prop's plan footprint, including its yaw, and the height it reaches. */
const toBox = (prop: PlacedProp): Box | null => {
  const bounds = prop.bounds;
  if (bounds === undefined) return null;
  const scale = Number.isFinite(prop.scale) && prop.scale > 0 ? prop.scale : 1;
  const halfX = (bounds[0] * scale) / 2;
  const halfZ = (bounds[2] * scale) / 2;
  const centre = prop.boundsCentre ?? [0, 0, 0];
  const yaw = (prop.yaw * Math.PI) / 180;
  const cos = Math.abs(Math.cos(yaw));
  const sin = Math.abs(Math.sin(yaw));
  // The axis-aligned footprint of the rotated box: a bag laid at 15 degrees
  // covers slightly more ground than its own width, and a merge that ignored
  // that would leave one-cell holes along a course.
  const spanX = halfX * cos + halfZ * sin;
  const spanZ = halfX * sin + halfZ * cos;
  const centreX = prop.position[0] + centre[0] * scale;
  const centreZ = prop.position[2] + centre[2] * scale;
  const centreY = prop.position[1] + centre[1] * scale;
  return {
    id: prop.id,
    minX: centreX - spanX,
    maxX: centreX + spanX,
    minZ: centreZ - spanZ,
    maxZ: centreZ + spanZ,
    centreX,
    centreZ,
    top: centreY + (bounds[1] * scale) / 2,
  };
};

/**
 * The walls a set of stacked props makes, or nothing when they are a heap.
 *
 * Returns one box per connected region of ground that stands clear of its own
 * floor over enough area to be a wall.
 */
export const mergeStackedBags = (
  props: readonly PlacedProp[],
  options: WallMergeOptions,
): readonly WallRegion[] => {
  const cell = options.cell ?? DEFAULTS.cell;
  const minHeight = options.minHeight ?? DEFAULTS.minHeight;
  const minCells = options.minCells ?? DEFAULTS.minCells;
  const minProps = options.minProps ?? DEFAULTS.minProps;
  const surface = options.surface ?? "sand";
  const ground = options.ground;

  const boxes: Box[] = [];
  for (const prop of props) {
    const box = toBox(prop);
    if (box !== null) boxes.push(box);
  }
  if (boxes.length === 0) return [];

  const minX = Math.min(...boxes.map((box) => box.minX));
  const maxX = Math.max(...boxes.map((box) => box.maxX));
  const minZ = Math.min(...boxes.map((box) => box.minZ));
  const maxZ = Math.max(...boxes.map((box) => box.maxZ));

  const columns = Math.max(1, Math.ceil((maxX - minX) / cell));
  const rows = Math.max(1, Math.ceil((maxZ - minZ) / cell));
  const heights = new Float64Array(columns * rows).fill(Number.NEGATIVE_INFINITY);

  for (const box of boxes) {
    const c0 = Math.max(0, Math.floor((box.minX - minX) / cell));
    const c1 = Math.min(columns - 1, Math.floor((box.maxX - minX) / cell));
    const r0 = Math.max(0, Math.floor((box.minZ - minZ) / cell));
    const r1 = Math.min(rows - 1, Math.floor((box.maxZ - minZ) / cell));
    for (let row = r0; row <= r1; row += 1) {
      for (let column = c0; column <= c1; column += 1) {
        const index = row * columns + column;
        heights[index] = Math.max(heights[index] ?? Number.NEGATIVE_INFINITY, box.top);
      }
    }
  }

  const cellGround = (index: number): number => {
    const row = Math.floor(index / columns);
    const column = index - row * columns;
    return ground(minX + (column + 0.5) * cell, minZ + (row + 0.5) * cell);
  };

  const isWall = (index: number): boolean => {
    const top = heights[index];
    if (top === undefined || !Number.isFinite(top)) return false;
    return top - cellGround(index) >= minHeight - 1e-6;
  };

  const seen = new Uint8Array(columns * rows);
  const regions: WallRegion[] = [];
  for (let start = 0; start < seen.length; start += 1) {
    if (seen[start] === 1 || !isWall(start)) continue;
    // 4-connectivity: a wall is one object where its cells touch along an edge.
    const stack = [start];
    seen[start] = 1;
    let cells = 0;
    let x0 = Number.POSITIVE_INFINITY;
    let x1 = Number.NEGATIVE_INFINITY;
    let z0 = Number.POSITIVE_INFINITY;
    let z1 = Number.NEGATIVE_INFINITY;
    let top = Number.NEGATIVE_INFINITY;
    let base = Number.POSITIVE_INFINITY;
    while (stack.length > 0) {
      const index = stack.pop() as number;
      const row = Math.floor(index / columns);
      const column = index - row * columns;
      cells += 1;
      x0 = Math.min(x0, minX + column * cell);
      x1 = Math.max(x1, minX + (column + 1) * cell);
      z0 = Math.min(z0, minZ + row * cell);
      z1 = Math.max(z1, minZ + (row + 1) * cell);
      top = Math.max(top, heights[index] ?? top);
      base = Math.min(base, cellGround(index));
      const neighbours = [
        row > 0 ? index - columns : -1,
        row < rows - 1 ? index + columns : -1,
        column > 0 ? index - 1 : -1,
        column < columns - 1 ? index + 1 : -1,
      ];
      for (const neighbour of neighbours) {
        if (neighbour < 0 || seen[neighbour] === 1 || !isWall(neighbour)) continue;
        seen[neighbour] = 1;
        stack.push(neighbour);
      }
    }
    if (cells < minCells) continue;
    // How many props are actually in this region: a wall is made of many, and a
    // trunk lying on the sand is one.
    const members = boxes.filter((box) => box.centreX >= x0 && box.centreX <= x1 && box.centreZ >= z0 && box.centreZ <= z1);
    if (members.length < minProps) continue;
    regions.push({
      id: `bag_wall_${regions.length + 1}`,
      min: [x0, Math.min(base, ...members.map((box) => box.top)), z0],
      max: [x1, top, z1],
      surface,
      cells,
      props: members.length,
    });
  }

  return regions;
};
