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
import { PIT_STAIR_NOTCH, createRelief, pitFloorHeight, type Bounds, type Cut, type ReliefNotch } from "@echo/terrain";

export type { Bounds } from "@echo/terrain";
export * from "./collision.js";
export * from "./wall-merge.js";


/**
 * The ledge an excavation leaves between its opening and its floor.
 *
 * Exported because the mesh builder needs the same number to lay out the cut
 * faces, and it used to carry its own copy of this formula. A formula written
 * twice agrees until someone changes one of them, and then the ground and the
 * geometry disagree in a way no test catches.
 */
export const ledgeFor = (w: number, d: number): number => Math.min(1.5, Math.max(0.7, Math.min(w, d) * 0.11));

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
  /**
   * The floor's own level, before any relief it carries.
   *
   * `height` is what a player stands on and it wobbles; this is the plane the
   * builder laid. Anything that has to meet the floor - a stair flight, a prop, a
   * cut - takes this number, so nothing has to re-derive it and drift by a
   * quarter of a metre.
   */
  readonly level: number;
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
      level: floorY,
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
      level: floorY,
    };
  }
  return null;
};

export const cutFloors = (structures: readonly StructureSpec[]): readonly CutFloor[] =>
  structures.map(floorFor).filter((floor): floor is CutFloor => floor !== null);

/**
 * The ledge band of a cut: the ring between its opening and the floor inside it.
 *
 * This is not a second measurement of the pit. The opening is `cutFor`, the floor
 * is `floorFor`, and the band is the opening minus the floor — for the main pit
 * that is the 1.64 m ring from the rim in to the floor edge at z 2.64, and both
 * of those numbers already existed. Derived here so the band cannot drift from
 * the two rectangles that make it.
 *
 * What it is for: inside a cut, the sampler used to answer "nothing measured
 * here" for the whole ring, which is the same answer it gave for the open hole.
 * A footprint standing on the ring is on ground at the top of the cut, not over
 * the void, and the two have to be distinguishable.
 *
 * Only excavations have one. A trench's ring is `trenchWallFor` — the wall's own
 * thickness, a face rather than a bench — so it stays part of the cut.
 */
export interface LedgeBand {
  readonly id: string;
  readonly covers: (x: number, z: number) => boolean;
  readonly height: (x: number, z: number) => number;
}

export const ledgeBandFor = (
  spec: StructureSpec,
  relief: (x: number, z: number) => number,
): LedgeBand | null => {
  if (spec.kind !== "excavation") return null;
  const floor = floorFor(spec);
  if (floor === null) return null;
  const halfX = spec.size[0] / 2;
  const halfZ = spec.size[2] / 2;
  return {
    id: spec.id,
    covers: (x, z) => {
      const [lx, lz] = localOf(floor, x, z);
      const inOpening = Math.abs(lx) <= halfX && Math.abs(lz) <= halfZ;
      const offFloor = Math.abs(lx) > floor.halfX || Math.abs(lz) > floor.halfZ;
      return inOpening && offFloor;
    },
    // The band is the rim: its surface is the plateau, sampled by the same relief
    // the plateau uses, so the two meet exactly where the opening starts.
    height: (x, z) => relief(x, z),
  };
};

export const ledgeBands = (
  structures: readonly StructureSpec[],
  relief: (x: number, z: number) => number,
): readonly LedgeBand[] =>
  structures
    .map((spec) => ledgeBandFor(spec, relief))
    .filter((band): band is LedgeBand => band !== null);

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
  /** The ledge bands: solid ground inside a cut's opening, outside its floor. */
  readonly ledges: readonly LedgeBand[];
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

/**
 * The stair notch, landed on a given floor.
 *
 * The flight's head is `drop` below the plateau and it has to reach the floor in
 * whole risers, so the riser follows from the floor rather than being a constant
 * beside it: with the pit's real floor the six risers are 0.2033, and the flight
 * ends on the slab instead of 0.30 m under it. Six, not seven: seven treads make
 * six risers, which is what the geometry says and what `PIT_STAIR_NOTCH` is cut
 * to.
 */
export const notchOnto = (floor: number): ReliefNotch => {
  const treads = Math.max(2, Math.round((PIT_STAIR_NOTCH.x1 - PIT_STAIR_NOTCH.x0) / PIT_STAIR_NOTCH.tread));
  const risers = treads - 1;
  const riser = (Math.abs(floor) - PIT_STAIR_NOTCH.drop) / risers;
  return { ...PIT_STAIR_NOTCH, floor, riser };
};

export const supportContext = (
  structures: readonly StructureSpec[],
  bounds: Bounds,
): SupportContext => {
  const cuts = structures
    .filter((spec) => spec.kind === "excavation" || spec.kind === "trench")
    .map(cutFor);
  // The pit's west flight is cut into the field itself, so the ground, the props
  // and the rock mask read one surface rather than the terrain and a floor mesh
  // that have to be kept in agreement.
  // The stair notch lands on the pit's floor, and the pit's floor is the level
  // the excavation's builder laid, not the depth of the hole it was dug in. The
  // notch used to carry -2.8, which is `pit_main`'s own size.y: the bottom of the
  // excavation, a quarter of a metre under the slab a player stands on. The last
  // three risers of the flight were drawn below the floor and the ground the
  // player walks on, and anything measuring from the notch was out by 0.30 m in
  // the other direction.
  const pit = structures.find((spec) => spec.id === "pit_main");
  const pitFloor = pit === undefined ? null : floorFor(pit);
  const notch = pitFloor === null ? PIT_STAIR_NOTCH : notchOnto(pitFloor.level);
  const relief = pit === undefined
    ? createRelief({ bounds, cuts })
    : createRelief({ bounds, cuts, notch });
  return { bounds, cuts, floors: cutFloors(structures), relief, ledges: ledgeBands(structures, relief) };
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

/**
 * Where the stairs go through the pit's west wall.
 *
 * The stone stairs are 1.40 m wide in z, from z 3.90 to 5.30, running along x
 * from the plateau at 1.40 to the floor at 5.00. The gap is 1.70 m so a 0.35 m
 * capsule passes with clearance at both edges instead of grazing them, and it
 * is a constant because the wall and the stairs must agree on it: the stairs
 * are not in the repository yet, and when they land they sit in this opening.
 */
const ACCESS_GAP = { z0: 3.75, z1: 5.45 } as const;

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
      // The way in is a gap in the wall, not a wall with steps leaning on it.
      // The gap is exact rather than a dropped segment: the wall is built over
      // the ranges of this side that are not the gap, so a 1.70 m opening stays
      // 1.70 m whatever the segment length is.
      // The gap is authored in world z and this side is walked in the cut's own
      // frame, so it is moved into that frame first. The pit is unrotated, and a
      // rotated cut with a gap would need the gap rotated with it.
      const gap = sideIndex === 2 && floor.id === "pit_main" && floor.yaw === 0 ? ACCESS_GAP : null;
      const runs: ReadonlyArray<readonly [number, number]> = gap === null
        ? [[0, 1]]
        // Each wall box is halfThickness wider than the run it is built from, so
        // the run stops halfThickness short of the opening: the gap the player
        // walks through is the gap in the wall's faces, not the gap in the
        // numbers that generated it.
        : [
            [0, (gap.z0 - halfThickness - floor.centreZ - az) / (bz - az)],
            [(gap.z1 + halfThickness - floor.centreZ - az) / (bz - az), 1],
          ];
      for (const [runStart, runEnd] of runs) {
        const length = Math.hypot(bx - ax, bz - az) * (runEnd - runStart);
        if (length <= 0) continue;
        const count = Math.max(1, Math.ceil(length / segment));
        for (let index = 0; index < count; index += 1) {
          const t0 = runStart + ((runEnd - runStart) * index) / count;
          const t1 = runStart + ((runEnd - runStart) * (index + 1)) / count;
          const [x0, z0] = toWorld(ax + (bx - ax) * t0, az + (bz - az) * t0);
          const [x1, z1] = toWorld(ax + (bx - ax) * t1, az + (bz - az) * t1);
          boxes.push({
            id: `${floor.id}_wall_${sideIndex}_${index}`,
            min: [Math.min(x0, x1) - halfThickness, bottom, Math.min(z0, z1) - halfThickness],
            max: [Math.max(x0, x1) + halfThickness, top, Math.max(z0, z1) + halfThickness],
          });
        }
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
    // A cut with no way out is a room with the door painted on it. The pit has
    // its own staircase and a gap in the wall for it; every other cut is a
    // sealed rectangle of collider from floor to rim, and a player who drops
    // into one cannot leave it. This is a stopgap and it is named like one:
    // boxes, inside the cut's own floor rectangle, until a real staircase
    // exists for that cut. It disappears on its own the day the level carries
    // stairs for the whole site.
    if (floor.id !== "pit_main") {
      const spec = structures.find((candidate) => candidate.id === floor.id);
      if (spec === undefined) continue;
      const top = spec.position[1];
      const bottom = top - spec.size[1] - 0.2;
      const rise = 0.22;
      const tread = 0.3;
      const steps = Math.max(1, Math.ceil((top - (bottom + 0.2)) / rise));
      const run = steps * tread;
      // The staircase runs along the cut's own local x, up towards +x, and it
      // has to fit inside the floor rectangle or it climbs into the wall.
      const fit = Math.min(1, floor.halfX * 2 / Math.max(run, 0.001));
      const stepRun = run * fit;
      const width = Math.min(1.4, Math.max(0.6, floor.halfZ * 2 - 0.2));
      const startLocalX = floor.halfX - stepRun;
      const yaw = (floor.yaw * Math.PI) / 180;
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      for (let index = 0; index < steps; index += 1) {
        const a = startLocalX + (stepRun * index) / steps;
        const b = startLocalX + (stepRun * (index + 1)) / steps;
        const y = top - ((index + 1) * (top - bottom)) / steps;
        const corners: readonly (readonly [number, number])[] = [
          [a, -width / 2],
          [b, -width / 2],
          [a, width / 2],
          [b, width / 2],
        ];
        const world = corners.map(([lx, lz]) => [
          floor.centreX + lx * cos + lz * sin,
          floor.centreZ - lx * sin + lz * cos,
        ] as const);
        const xs = world.map((point) => point[0]);
        const zs = world.map((point) => point[1]);
        boxes.push({
          id: `temp_access_${floor.id}_step_${index}`,
          min: [Math.min(...xs), bottom, Math.min(...zs)],
          max: [Math.max(...xs), y, Math.max(...zs)],
        });
      }
      continue;
    }
    const spec = structures.find((candidate) => candidate.id === floor.id);
    if (spec === undefined) continue;
    const top = spec.position[1];
    const bottom = top - spec.size[1] - 0.2;
    const rise = 0.22;
    const tread = 0.3;
    const steps = Math.max(1, Math.ceil((top - (bottom + 0.2)) / rise));
    // The same run the stone stairs are designed on: from the plateau at x 1.40
    // down to the floor at 5.00, through the gap in the west wall, 1.40 m wide
    // in z. The temporary one is boxes, and it is measured against the same
    // numbers so the real one drops into the same hole.
    const startX = 1.4;
    for (let index = 0; index < steps; index += 1) {
      const x0 = startX + index * tread;
      const y = top - (index + 1) * rise;
      boxes.push({
        id: `temp_access_pit_step_${index}`,
        min: [x0, bottom, 3.9],
        max: [x0 + tread, y, 5.3],
      });
    }
  }
  return boxes;
};

/**
 * The surface the level draws, and the only one anything samples.
 *
 * The plateau carries wind ripples near the camp; a cut floor does not, because
 * it is a dug floor and the clipmap does not draw over it at all. This is the
 * one function that knows both, so the mesh, the props and anything else that
 * asks where the ground is get the same answer.
 *
 * It exists because they used to disagree. The clipmap drew `supportAt +
 * ripples` while props were placed on `supportAt`, so every prop within the
 * ripple field stood up to 2.5 cm under the ground it was standing on: small
 * enough to look like nothing, large enough to read as wrong once you notice.
 */
export const groundSurface = (
  context: SupportContext,
  ripple: (x: number, z: number) => number,
): ((x: number, z: number) => number) => {
  const inside = (x: number, z: number): boolean =>
    context.cuts.some((cut) => x > cut.x0 && x < cut.x1 && z > cut.z0 && z < cut.z1);
  return (x, z) => {
    const height = supportAt(x, z, context);
    return inside(x, z) ? height : height + ripple(x, z);
  };
};
/**
 * Colliders for the props the player must not walk through.
 *
 * The player's collision world was built from the level's authored colliders,
 * the walls of every cut and the temporary stairs, and from no prop at all:
 * crates, the survey table, the recorder case and the tents were walk-through,
 * which is what "there is no physics" looks like from inside the game.
 *
 * A prop's box comes from the bounds of the model it draws, at the transform
 * the scene placed it with, so there is one source of truth for where a prop
 * is: whatever the renderer used. Boxes flatter than the player's step height
 * are left out - a sandbag course is a step, not a wall, and turning eighty-six
 * bags into walls would fence the camp off from itself.
 */
export interface PropVolume {
  readonly id: string;
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

export interface PropCollider {
  readonly id: string;
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
  readonly surface: "sand";
}

export const propColliders = (
  volumes: readonly PropVolume[],
  stepHeight = 0.35,
  minimumFootprint = 0.12,
): readonly PropCollider[] => {
  const colliders: PropCollider[] = [];
  for (const volume of volumes) {
    const height = volume.max[1] - volume.min[1];
    const width = volume.max[0] - volume.min[0];
    const depth = volume.max[2] - volume.min[2];
    if (height <= stepHeight) continue;
    if (width < minimumFootprint || depth < minimumFootprint) continue;
    colliders.push({ id: volume.id, min: volume.min, max: volume.max, surface: "sand" });
  }
  return colliders;
};

/**
 * Where a ladder out of a cut puts the player.
 *
 * A ladder inside a cut stands on the cut's floor and leans on its rim, so
 * "climb it" means "end up on the plateau beside the hole", not "end up at the
 * top of the ladder" — the top of the ladder is directly above the hole, and a
 * player placed there falls straight back in. The exit is therefore taken from
 * the cut's own rectangle: the nearest edge to the ladder, and a stride beyond
 * it, at the plateau's height there.
 *
 * The rim comes from the same relief the ground is drawn with, so the exit is
 * on the surface the player will be standing on and not on a plane beside it.
 */
export const climbExit = (
  structures: readonly StructureSpec[],
  bounds: Bounds,
  x: number,
  z: number,
  clearance = 0.9,
): { readonly x: number; readonly y: number; readonly z: number } | null => {
  const context = supportContext(structures, bounds);
  for (const spec of structures) {
    const floor = context.floors.find((candidate) => candidate.id === spec.id);
    if (floor === undefined) continue;
    // The cut's own rectangle in world axes, which is the hole a player falls
    // into. Its floor rectangle is smaller - the dig leaves a ledge - and
    // stepping off the floor by a stride can still leave the player inside the
    // hole, standing on the ledge ring above the drop.
    const cut = cutFor(spec);
    if (!(x > cut.x0 && x < cut.x1 && z > cut.z0 && z < cut.z1)) continue;
    const east = cut.x1 - x;
    const west = x - cut.x0;
    const north = cut.z1 - z;
    const south = z - cut.z0;
    const nearest = Math.min(east, west, north, south);
    let outX = x;
    let outZ = z;
    if (nearest === east) outX = cut.x1 + clearance;
    else if (nearest === west) outX = cut.x0 - clearance;
    else if (nearest === north) outZ = cut.z1 + clearance;
    else outZ = cut.z0 - clearance;
    return { x: outX, y: context.relief(outX, outZ), z: outZ };
  }
  return null;
};

