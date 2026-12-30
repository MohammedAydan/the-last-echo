/**
 * Collision for the level's own geometry.
 *
 * The plan fixes Ammo.js as the shipping physics backend, but the runtime does
 * not have one: PlayCanvas's physics is ammo.js, a WebAssembly Bullet port the
 * engine does not bundle, and nothing in this repository loads it. So the
 * character is solved analytically, against boxes, in this file.
 *
 * The boxes are the part that matters. They are **generated from the level's own
 * data** — `manifest.structures` — not hand-authored, because a hand-authored
 * collider drifts from the level the moment anything moves, and this level's did:
 * its `tent_a_body` still sits over the trench while the tent is three metres
 * away. Each box is a centre, three half extents and a yaw, which is the shape a
 * Bullet box takes: `btBoxShape(halfExtents)` on a body at `centre` with a
 * rotation of `yaw`. Swapping the solver later replaces this file's intersection
 * tests and leaves every collider in the game untouched.
 *
 * Two things are deliberately *not* here. There is no mesh collision: a trimesh
 * needs the physics backend. And there is no dynamic body: nothing in the level
 * falls, settles or is pushed, so a rigid-body engine would be a dependency
 * bought for a problem the game does not have yet.
 */
import type { SurfaceType } from "../audio/footsteps.js";
import { STEP_HEIGHT } from "./movement.js";

export interface Vec3Like {
  readonly 0: number;
  readonly 1: number;
  readonly 2: number;
}

/** An axis-aligned box: the form the level manifest authors a collider in. */
export interface Collider {
  readonly id: string;
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
  readonly surface: SurfaceType;
}

/**
 * A box with a rotation about the vertical axis.
 *
 * This is the form a generated collider takes, and the form a physics engine
 * consumes. `yaw` is radians, counter-clockwise seen from above, the same
 * convention the renderer uses for an entity's yaw, so a collider generated for
 * a structure at 12 degrees sits under the structure that was drawn at 12
 * degrees.
 */
export interface BoxCollider {
  readonly id: string;
  readonly centre: readonly [number, number, number];
  readonly halfExtents: readonly [number, number, number];
  readonly yaw: number;
  readonly surface: SurfaceType;
}

export type ColliderShape = Collider | BoxCollider;

/**
 * A surface you can walk up, generated from the level.
 *
 * A spoil heap is not a wall and it is not flat ground: it is the one slope in
 * the level the player is supposed to be able to climb. A box collider makes it
 * a 2.6 m barrier; the height field does not know it exists. So it is its own
 * shape — a footprint with a height at each end of one axis — which is a plane,
 * and a plane is what a physics engine would give a box rotated about its
 * horizontal axis.
 */
export interface RampCollider {
  readonly id: string;
  /** Footprint in world axes: a ramp is generated unrotated. */
  readonly min: readonly [number, number];
  readonly max: readonly [number, number];
  /** Height at the `min` end of `axis`, and at the `max` end. */
  readonly lowY: number;
  readonly highY: number;
  readonly axis: "x" | "z";
  readonly surface: SurfaceType;
}

export interface CollisionOptions {
  readonly ramps?: readonly RampCollider[];
  readonly maxSlopeRadians?: number;
}

/** The steepest ground the player can stand on or walk up, in radians. */
export const DEFAULT_MAX_SLOPE_RADIANS = (40 * Math.PI) / 180;

interface Box {
  readonly id: string;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly hx: number;
  readonly hy: number;
  readonly hz: number;
  readonly cos: number;
  readonly sin: number;
  readonly surface: SurfaceType;
}

interface Ramp {
  readonly id: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly lowY: number;
  readonly highY: number;
  readonly axis: "x" | "z";
  readonly surface: SurfaceType;
}

const overlaps = (aMin: number, aMax: number, bMin: number, bMax: number): boolean => aMin < bMax && aMax > bMin;

const isBox = (shape: ColliderShape): shape is BoxCollider => "centre" in shape;

const toBox = (shape: ColliderShape): Box => {
  if (isBox(shape)) {
    return {
      id: shape.id,
      cx: shape.centre[0],
      cy: shape.centre[1],
      cz: shape.centre[2],
      hx: Math.abs(shape.halfExtents[0]),
      hy: Math.abs(shape.halfExtents[1]),
      hz: Math.abs(shape.halfExtents[2]),
      cos: Math.cos(shape.yaw),
      sin: Math.sin(shape.yaw),
      surface: shape.surface,
    };
  }
  return {
    id: shape.id,
    cx: (shape.min[0] + shape.max[0]) / 2,
    cy: (shape.min[1] + shape.max[1]) / 2,
    cz: (shape.min[2] + shape.max[2]) / 2,
    hx: Math.abs(shape.max[0] - shape.min[0]) / 2,
    hy: Math.abs(shape.max[1] - shape.min[1]) / 2,
    hz: Math.abs(shape.max[2] - shape.min[2]) / 2,
    cos: 1,
    sin: 0,
    surface: shape.surface,
  };
};

export class CollisionWorld {
  private readonly boxList: readonly Box[];
  private readonly rampList: readonly Ramp[];
  private readonly maxSlope: number;

  /**
   * `ground` is the surface under a point when no collider covers it: the same
   * function that places every prop (`supportAt` in @echo/support). It is
   * injected rather than imported so this package stays free of the terrain
   * module, and it is injected rather than defaulted at the call site so there
   * is exactly one surface in the game and not two that agree by accident.
   *
   * `surfaceUnder` is what the renderer draws at a point, for the same reason:
   * the renderer owns which surface is where.
   */
  constructor(
    colliders: readonly ColliderShape[],
    private readonly ground: (x: number, z: number) => number = () => 0,
    private readonly surfaceUnder?: (x: number, z: number) => SurfaceType,
    options: CollisionOptions = {},
  ) {
    this.boxList = colliders.map(toBox);
    this.rampList = (options.ramps ?? []).map((ramp) => ({
      id: ramp.id,
      minX: Math.min(ramp.min[0], ramp.max[0]),
      maxX: Math.max(ramp.min[0], ramp.max[0]),
      minZ: Math.min(ramp.min[1], ramp.max[1]),
      maxZ: Math.max(ramp.min[1], ramp.max[1]),
      lowY: ramp.lowY,
      highY: ramp.highY,
      axis: ramp.axis,
      surface: ramp.surface,
    }));
    this.maxSlope = options.maxSlopeRadians ?? DEFAULT_MAX_SLOPE_RADIANS;
  }

  get all(): readonly BoxCollider[] {
    return this.boxList.map((box) => ({
      id: box.id,
      centre: [box.cx, box.cy, box.cz] as const,
      halfExtents: [box.hx, box.hy, box.hz] as const,
      yaw: Math.atan2(box.sin, box.cos),
      surface: box.surface,
    }));
  }

  /** Every walkable slope in the world, in the shape a physics engine would be handed. */
  get ramps(): readonly RampCollider[] {
    return this.rampList.map((ramp) => ({
      id: ramp.id,
      min: [ramp.minX, ramp.minZ] as const,
      max: [ramp.maxX, ramp.maxZ] as const,
      lowY: ramp.lowY,
      highY: ramp.highY,
      axis: ramp.axis,
      surface: ramp.surface,
    }));
  }

  /** The steepest ground the player may stand on, in radians. */
  get maxSlopeRadians(): number {
    return this.maxSlope;
  }

  /**
   * True when a vertical cylinder of `radius` from `feetY` to `feetY + height`
   * intersects any box. A small skin is subtracted so standing exactly on a
   * surface does not count as a collision.
   *
   * A ramp is ground, not an obstacle, and the player stands on it instead of
   * being stopped by it - until the face in front of them is taller than a step.
   * Without that second clause a ramp is a surface with no sides: the spoil heap
   * is a plane over its whole footprint, so a player walking into it from the
   * high end or from either side passed through the mound at ground level and out
   * the other side, while the authored box it replaced would have stopped all
   * three. Standing on the ramp still works, because there the surface is at the
   * feet and the difference is nothing; walking up from the low end still works,
   * because the rise per stride is 8 mm against a 350 mm step.
   */
  blocked(x: number, z: number, radius: number, feetY: number, height: number): boolean {
    if (this.blockingBox(x, z, radius, feetY, height) !== null) return true;
    for (const ramp of this.rampList) {
      if (!this.onRamp(ramp, x, z)) continue;
      if (this.rampHeight(ramp, x, z) > feetY + STEP_HEIGHT) return true;
    }
    return false;
  }

  /**
   * Top of the highest box the capsule would hit at this position, or null when
   * nothing blocks. Used for step-up: the obstacle under the capsule's front
   * edge is what the player is trying to climb, not whatever sits under its
   * centre.
   */
  blockingTop(x: number, z: number, radius: number, feetY: number, height: number): number | null {
    const box = this.blockingBox(x, z, radius, feetY, height);
    return box === null ? null : box.cy + box.hy;
  }

  /** Highest walkable surface under a point, or the ground when nothing covers it. */
  heightAt(x: number, z: number, maxHeight = 3): number {
    let best = this.ground(x, z);
    for (const box of this.boxList) {
      if (!this.covers(box, x, z, 0)) continue;
      const top = box.cy + box.hy;
      if (top <= maxHeight && top > best) best = top;
    }
    for (const ramp of this.rampList) {
      if (!this.onRamp(ramp, x, z)) continue;
      const top = this.rampHeight(ramp, x, z);
      if (top <= maxHeight && top > best) best = top;
    }
    return best;
  }

  /**
   * Height the capsule is standing on: the highest surface under its footprint
   * that is not above the feet by more than `tolerance`. The centre point alone
   * is not enough once a foot is over a step.
   *
   * The terrain is the floor of this query. Starting at zero is what put a
   * player over the excavation on the plateau plane: with nothing under the
   * capsule the answer was the number 0, not the ground it was standing over.
   */
  supportHeight(x: number, z: number, radius: number, feetY: number, tolerance = 0.05): number {
    let best = this.ground(x, z);
    for (const box of this.boxList) {
      if (!this.covers(box, x, z, radius)) continue;
      const top = box.cy + box.hy;
      if (top <= feetY + tolerance && top > best) best = top;
    }
    for (const ramp of this.rampList) {
      if (!this.onRamp(ramp, x, z)) continue;
      const top = this.rampHeight(ramp, x, z);
      if (top <= feetY + tolerance && top > best) best = top;
    }
    return best;
  }

  /**
   * What a foot lands on at a point.
   *
   * The highest surface under the point that is at or below the feet wins: the
   * deck you are standing on, not the roof over your head. When nothing covers
   * the point it is the ground, and the ground's surface comes from the renderer.
   */
  surfaceAt(x: number, z: number, feetY = Number.POSITIVE_INFINITY): SurfaceType {
    let surface: SurfaceType = this.surfaceUnder?.(x, z) ?? "sand";
    let best = Number.NEGATIVE_INFINITY;
    for (const box of this.boxList) {
      if (!this.covers(box, x, z, 0)) continue;
      const top = box.cy + box.hy;
      if (top > feetY + 0.05) continue;
      if (top > best) {
        best = top;
        surface = box.surface;
      }
    }
    for (const ramp of this.rampList) {
      if (!this.onRamp(ramp, x, z)) continue;
      const top = this.rampHeight(ramp, x, z);
      if (top > feetY + 0.05) continue;
      if (top > best) {
        best = top;
        surface = ramp.surface;
      }
    }
    return surface;
  }

  /**
   * Steepness of the ground at a point, in radians, from the height field.
   *
   * A height field has no normal, so it is measured: the gradient over a
   * footprint-sized span, which is the scale a boot is. Colliders do not
   * contribute — a box is a wall or a step, and the step is handled by height.
   */
  slopeAt(x: number, z: number, span = 0.3): number {
    const half = Math.max(0.05, span / 2);
    const dx = (this.ground(x + half, z) - this.ground(x - half, z)) / (2 * half);
    const dz = (this.ground(x, z + half) - this.ground(x, z - half)) / (2 * half);
    return Math.atan(Math.hypot(dx, dz));
  }

  /** True when the ground at a point is gentle enough to stand on. */
  isWalkable(x: number, z: number): boolean {
    return this.slopeAt(x, z) <= this.maxSlope + 1e-6;
  }

  /**
   * Downhill direction of the ground at a point, as a unit vector, or null when
   * the ground is flat enough that nothing slides.
   */
  downhillAt(x: number, z: number, span = 0.3): { readonly x: number; readonly z: number } | null {
    const half = Math.max(0.05, span / 2);
    const dx = (this.ground(x + half, z) - this.ground(x - half, z)) / (2 * half);
    const dz = (this.ground(x, z + half) - this.ground(x, z - half)) / (2 * half);
    const length = Math.hypot(dx, dz);
    if (length < 1e-4) return null;
    return { x: -dx / length, z: -dz / length };
  }

  private blockingBox(x: number, z: number, radius: number, feetY: number, height: number): Box | null {
    const skin = 0.001;
    const bottom = feetY + skin;
    const top = feetY + height - skin;
    for (const box of this.boxList) {
      if (!overlaps(bottom, top, box.cy - box.hy, box.cy + box.hy)) continue;
      if (!this.covers(box, x, z, radius)) continue;
      return box;
    }
    return null;
  }

  /**
   * True when a point, grown by `radius`, is inside the box's footprint.
   *
   * The radius is added to the half extents in the box's own frame, which is the
   * standard approximation for a capsule against a box: exact along the faces,
   * slightly generous at the corners, and never generous enough to let a body
   * through.
   */
  private covers(box: Box, x: number, z: number, radius: number): boolean {
    const dx = x - box.cx;
    const dz = z - box.cz;
    const localX = dx * box.cos - dz * box.sin;
    const localZ = dx * box.sin + dz * box.cos;
    return Math.abs(localX) <= box.hx + radius && Math.abs(localZ) <= box.hz + radius;
  }

  private onRamp(ramp: Ramp, x: number, z: number): boolean {
    return x >= ramp.minX && x <= ramp.maxX && z >= ramp.minZ && z <= ramp.maxZ;
  }

  private rampHeight(ramp: Ramp, x: number, z: number): number {
    const along = ramp.axis === "x"
      ? (x - ramp.minX) / Math.max(1e-6, ramp.maxX - ramp.minX)
      : (z - ramp.minZ) / Math.max(1e-6, ramp.maxZ - ramp.minZ);
    const t = Math.min(1, Math.max(0, along));
    return ramp.lowY + (ramp.highY - ramp.lowY) * t;
  }
}
