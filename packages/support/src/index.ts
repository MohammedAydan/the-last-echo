/**
 * What a prop stands on.
 *
 * The plateau is not a plane: the ground mesh carries relief, and the dig cuts
 * holes in it whose floors sit two to three metres down. A prop placed at its
 * manifest y with no support query lands on the rim height whatever is under
 * it, so a ladder authored beside the pit ends up hanging in the air over the
 * floor. Everything that stands on the ground asks this module instead.
 *
 * Three surfaces exist, in this order of authority for a given x/z:
 *  1. the floor of a cut (an excavation's displaced floor, a trench's slab),
 *  2. the plateau itself, `createRelief`, which fades to nothing within three
 *     metres of a cut edge so a trench wall stays a clean cut,
 *  3. nothing: a point inside a cut rectangle but outside its floor is on the
 *     ledge ring, where the visible surface is the cut's upper wall band. That
 *     falls back to the plateau height, which is what the ledge meets at the
 *     rim.
 */
import type { StructureSpec } from "@echo/shared-contracts";
import { createRelief, pitFloorHeight, type Bounds, type Cut } from "@echo/terrain";

export type { Bounds } from "@echo/terrain";


/** The ledge an excavation leaves between its opening and its floor. */
const ledgeFor = (w: number, d: number): number => Math.min(1.5, Math.max(0.7, Math.min(w, d) * 0.11));

/** The wall a trench leaves between its opening and its floor. */
const trenchWallFor = (w: number, d: number): number => Math.min(0.55, Math.min(w, d) * 0.18);

/** A floor inside a cut: a rectangle in the structure's own frame plus its height. */
export interface CutFloor {
  readonly id: string;
  readonly yaw: number;
  readonly centreX: number;
  readonly centreZ: number;
  readonly halfX: number;
  readonly halfZ: number;
  readonly height: (localX: number, localZ: number) => number;
}

/** The cut rectangle a structure takes out of the plateau, yaw included. */
export const cutFor = (spec: StructureSpec): Cut => {
  const yaw = ((spec.yaw ?? 0) * Math.PI) / 180;
  const halfW = (Math.abs(Math.cos(yaw)) * spec.size[0] + Math.abs(Math.sin(yaw)) * spec.size[2]) / 2;
  const halfD = (Math.abs(Math.sin(yaw)) * spec.size[0] + Math.abs(Math.cos(yaw)) * spec.size[2]) / 2;
  return {
    x0: spec.position[0] - halfW,
    x1: spec.position[0] + halfW,
    z0: spec.position[2] - halfD,
    z1: spec.position[2] + halfD,
  };
};

/**
 * The floor a cut presents, or null for a structure that cuts nothing.
 *
 * The numbers are the builders' own: an excavation lays its floor a metre wider
 * than its inner opening at `-depth + 0.3`, and a trench lays a quarter-metre
 * slab whose top is `-depth + 0.245`. Both are read here rather than re-guessed,
 * so the surface a prop rests on is the surface the player walks on.
 */
export const floorFor = (spec: StructureSpec): CutFloor | null => {
  const [w, depth, d] = spec.size;
  const yaw = spec.yaw ?? 0;
  if (spec.kind === "excavation") {
    const ledge = ledgeFor(w, d);
    const floorW = w - ledge * 4 + 2;
    const floorD = d - ledge * 4 + 2;
    const floorY = spec.position[1] - depth + 0.3;
    return {
      id: spec.id,
      yaw,
      centreX: spec.position[0],
      centreZ: spec.position[2],
      halfX: floorW / 2,
      halfZ: floorD / 2,
      height: (x, z) => pitFloorHeight(floorW, floorD, floorY, x, z),
    };
  }
  if (spec.kind === "trench") {
    const wall = trenchWallFor(w, d);
    const floorY = spec.position[1] - depth + 0.245;
    return {
      id: spec.id,
      yaw,
      centreX: spec.position[0],
      centreZ: spec.position[2],
      halfX: (w - wall * 2) / 2,
      halfZ: (d - wall * 2) / 2,
      height: () => floorY,
    };
  }
  return null;
};

export const cutFloors = (structures: readonly StructureSpec[]): readonly CutFloor[] =>
  structures.map(floorFor).filter((floor): floor is CutFloor => floor !== null);

const localOf = (floor: CutFloor, x: number, z: number): readonly [number, number] => {
  const yaw = (-floor.yaw * Math.PI) / 180;
  const dx = x - floor.centreX;
  const dz = z - floor.centreZ;
  return [dx * Math.cos(yaw) - dz * Math.sin(yaw), dx * Math.sin(yaw) + dz * Math.cos(yaw)];
};

const onFloor = (floor: CutFloor, x: number, z: number): boolean => {
  const [lx, lz] = localOf(floor, x, z);
  return Math.abs(lx) <= floor.halfX && Math.abs(lz) <= floor.halfZ;
};

export interface SupportContext {
  readonly bounds: Bounds;
  readonly cuts: readonly Cut[];
  readonly floors: readonly CutFloor[];
  /** The plateau relief for this world, bound once instead of per query. */
  readonly relief: (x: number, z: number) => number;
}

/**
 * Where a prop's own origin goes, given the surface under it.
 *
 * The manifest's y is an offset above the surface, not a world height: a bucket
 * on the pit floor is authored at 0 like a bucket on the plateau, and a crate
 * stacked on another crate carries the lower crate's height. The runtime used
 * to place loaded props at the manifest y and nothing else, which is what put
 * the pit's props two and a half metres in the air.
 */
export const restingY = (authoredY: number, support: number): number => authoredY + support;

export const supportContext = (
  structures: readonly StructureSpec[],
  bounds: Bounds,
): SupportContext => {
  const cuts = structures
    .filter((spec) => spec.kind === "excavation" || spec.kind === "trench")
    .map(cutFor);
  return { bounds, cuts, floors: cutFloors(structures), relief: createRelief({ bounds, cuts }) };
};

/**
 * Height of the surface directly under a point: a cut floor where one covers
 * it, the plateau otherwise. Never returns a point's own prop: this is terrain.
 */
export const supportAt = (x: number, z: number, context: SupportContext): number => {
  let floor = Number.NEGATIVE_INFINITY;
  for (const candidate of context.floors) {
    if (!onFloor(candidate, x, z)) continue;
    const [lx, lz] = localOf(candidate, x, z);
    floor = Math.max(floor, candidate.height(lx, lz));
  }
  if (Number.isFinite(floor)) return floor;
  return context.relief(x, z);
};

/** A box that blocks movement, in world axes. */
export interface WallBox {
  readonly id: string;
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

/**
 * The walls of a cut, generated from the same rectangle its floor comes from.
 *
 * A cut is a hole: it has a floor and it has sides. The floor was modelled and
 * the sides were not, so a player who got down into the excavation could walk
 * straight out through the wall it was dug into. That is the same class of
 * defect as the floor being missing from the collision world, and it is worse
 * to watch: falling through the ground looks broken, walking through a wall
 * looks like a feature.
 *
 * Each wall stands on the floor rectangle, from the floor to the plateau, and
 * is cut into segments so a rotated cut still gets a wall that follows it: the
 * collision world only understands boxes in world axes, so a long diagonal wall
 * is approximated by short ones. A segment is at most `segment` metres of the
 * wall it replaces.
 */
export const wallColliders = (structures: readonly StructureSpec[], segment = 2): readonly WallBox[] => {
  const boxes: WallBox[] = [];
  const halfThickness = 0.15;
  for (const floor of cutFloors(structures)) {
    const spec = structures.find((candidate) => candidate.id === floor.id);
    if (spec === undefined) continue;
    const top = spec.position[1];
    const bottom = top - spec.size[1] - 0.2;
    const yaw = (floor.yaw * Math.PI) / 180;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const toWorld = (lx: number, lz: number): readonly [number, number] => [
      floor.centreX + lx * cos + lz * sin,
      floor.centreZ - lx * sin + lz * cos,
    ];
    // Four sides of the floor rectangle, each in the cut's own frame.
    const sides: ReadonlyArray<readonly [number, number, number, number]> = [
      [-floor.halfX, -floor.halfZ, floor.halfX, -floor.halfZ],
      [-floor.halfX, floor.halfZ, floor.halfX, floor.halfZ],
      [-floor.halfX, -floor.halfZ, -floor.halfX, floor.halfZ],
      [floor.halfX, -floor.halfZ, floor.halfX, floor.halfZ],
    ];
    sides.forEach(([ax, az, bx, bz], sideIndex) => {
      const length = Math.hypot(bx - ax, bz - az);
      const count = Math.max(1, Math.ceil(length / segment));
      for (let index = 0; index < count; index += 1) {
        const t0 = index / count;
        const t1 = (index + 1) / count;
        const [x0, z0] = toWorld(ax + (bx - ax) * t0, az + (bz - az) * t0);
        const [x1, z1] = toWorld(ax + (bx - ax) * t1, az + (bz - az) * t1);
        // The way in is a gap in the wall, not a wall with steps leaning on it.
        // It is left wherever the level has a way down, and today that is the
        // temporary staircase on the excavation's west side.
        if (sideIndex === 2 && floor.id === "pit_main" && Math.abs((z0 + z1) / 2 - floor.centreZ) < 0.8) continue;
        boxes.push({
          id: `${floor.id}_wall_${sideIndex}_${index}`,
          min: [Math.min(x0, x1) - halfThickness, bottom, Math.min(z0, z1) - halfThickness],
          max: [Math.max(x0, x1) + halfThickness, top, Math.max(z0, z1) + halfThickness],
        });
      }
    });
  }
  return boxes;
};

/**
 * A temporary way down into the excavation, and it is meant to look temporary.
 *
 * The pit is 2.5 m deep and 13 of the level's interactive props are on its
 * floor, so a sealed pit is a game whose first real interaction cannot be
 * walked to. The stone stairs are designed (12 steps, 0.22 rise, 0.30 tread)
 * and belong to the masonry kit, so this is a staircase of boxes generated from
 * the same floor rectangle as the walls, named so nobody mistakes it for the
 * real thing.
 *
 * It must not outlive them. `temporaryAccess` returns nothing once the level
 * contains a structure whose id or model names the real stairs, and a test
 * fails if both exist at once: a temporary way in that survives the real one is
 * two ways in, which is how a level ends up with a staircase to nowhere.
 */
export const temporaryAccess = (structures: readonly StructureSpec[]): readonly WallBox[] => {
  const permanent = structures.some((spec) => /stairs?/i.test(spec.id) || /stairs?/i.test(String(spec.model ?? "")));
  if (permanent) return [];
  const boxes: WallBox[] = [];
  for (const floor of cutFloors(structures)) {
    if (floor.id !== "pit_main") continue;
    const spec = structures.find((candidate) => candidate.id === floor.id);
    if (spec === undefined) continue;
    const top = spec.position[1];
    const bottom = top - spec.size[1] - 0.2;
    const rise = 0.22;
    const tread = 0.3;
    const halfDepth = 0.6;
    const steps = Math.max(1, Math.ceil((top - (bottom + 0.2)) / rise));
    // West of the floor rectangle, descending east into the pit.
    for (let index = 0; index < steps; index += 1) {
      const x0 = floor.centreX - floor.halfX + index * tread;
      const y = top - (index + 1) * rise;
      boxes.push({
        id: `temp_access_pit_step_${index}`,
        min: [x0, bottom, floor.centreZ - halfDepth],
        max: [x0 + tread, y, floor.centreZ + halfDepth],
      });
    }
  }
  return boxes;
};
