/**
 * Collision for blockout levels: axis-aligned boxes.
 *
 * The plan fixes Ammo.js as the shipping physics backend, but Phase 1 needs a
 * test course before any physics assets exist. The controller talks to this
 * narrow interface, so swapping in an Ammo-backed world later is a change here
 * and nowhere else. Colliders are simpler than render meshes, as AGENTS.md
 * requires.
 */
import type { SurfaceType } from "../audio/footsteps.js";

export interface Vec3Like {
  readonly 0: number;
  readonly 1: number;
  readonly 2: number;
}

export interface Collider {
  readonly id: string;
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
  readonly surface: SurfaceType;
}

const overlaps = (aMin: number, aMax: number, bMin: number, bMax: number): boolean => aMin < bMax && aMax > bMin;

export class CollisionWorld {
  /**
   * `ground` is the surface under a point when no collider covers it: the same
   * function that places every prop (`supportAt` in @echo/support). It is
   * injected rather than imported so this package stays free of the terrain
   * module, and it is injected rather than defaulted at the call site so there
   * is exactly one surface in the game and not two that agree by accident.
   */
  constructor(
    private readonly colliders: readonly Collider[],
    private readonly ground: (x: number, z: number) => number = () => 0,
    /**
     * The surface the renderer draws at a point, when no collider covers it.
     *
     * Without it this world knew one surface and its name was "sand": the
     * plateau draws four of them - wind-rippled sand, the gravel apron, cracked
     * mud, the camp's dusty soil - and every one of them sounded like sand under
     * a foot. Injected, not imported, for the same reason `ground` is: the
     * renderer owns which surface is where, and there must be one answer.
     */
    private readonly surfaceUnder?: (x: number, z: number) => SurfaceType,
  ) {}

  get all(): readonly Collider[] {
    return this.colliders;
  }

  /**
   * True when a vertical cylinder of `radius` from `feetY` to `feetY + height`
   * intersects any collider. A small skin is subtracted so standing exactly on
   * a surface does not count as a collision.
   */
  blocked(x: number, z: number, radius: number, feetY: number, height: number): boolean {
    const skin = 0.001;
    const bottom = feetY + skin;
    const top = feetY + height - skin;
    for (const collider of this.colliders) {
      if (!overlaps(x - radius, x + radius, collider.min[0], collider.max[0])) continue;
      if (!overlaps(z - radius, z + radius, collider.min[2], collider.max[2])) continue;
      if (!overlaps(bottom, top, collider.min[1], collider.max[1])) continue;
      return true;
    }
    return false;
  }

  /**
   * Top of the highest collider the capsule would hit at this position, or null
   * when nothing blocks. Used for step-up: the obstacle under the capsule's
   * front edge is what the player is trying to climb, not whatever sits under
   * its centre.
   */
  blockingTop(x: number, z: number, radius: number, feetY: number, height: number): number | null {
    const skin = 0.001;
    const bottom = feetY + skin;
    const top = feetY + height - skin;
    let highest: number | null = null;
    for (const collider of this.colliders) {
      if (!overlaps(x - radius, x + radius, collider.min[0], collider.max[0])) continue;
      if (!overlaps(z - radius, z + radius, collider.min[2], collider.max[2])) continue;
      if (!overlaps(bottom, top, collider.min[1], collider.max[1])) continue;
      if (highest === null || collider.max[1] > highest) highest = collider.max[1];
    }
    return highest;
  }

  /** Highest walkable surface under a point, or 0 for the ground plane. */
  heightAt(x: number, z: number, maxHeight = 3): number {
    let best = 0;
    for (const collider of this.colliders) {
      if (x < collider.min[0] || x > collider.max[0]) continue;
      if (z < collider.min[2] || z > collider.max[2]) continue;
      const top = collider.max[1];
      if (top <= maxHeight && top > best) best = top;
    }
    return best;
  }

  /**
   * Height the capsule is standing on: the highest collider top under its
   * footprint that is not above the feet by more than `tolerance`. The centre
   * point alone is not enough once a foot is over a step.
   */
  supportHeight(x: number, z: number, radius: number, feetY: number, tolerance = 0.05): number {
    // The terrain is the floor of this query. Starting at 0 is what put a player
    // over the excavation on the plateau plane: with nothing under the capsule
    // the answer was the number 0, not the ground it was standing over.
    let best = this.ground(x, z);
    for (const collider of this.colliders) {
      if (!overlaps(x - radius, x + radius, collider.min[0], collider.max[0])) continue;
      if (!overlaps(z - radius, z + radius, collider.min[2], collider.max[2])) continue;
      const top = collider.max[1];
      if (top <= feetY + tolerance && top > best) best = top;
    }
    return best;
  }

  surfaceAt(x: number, z: number): SurfaceType {
    let surface: SurfaceType = this.surfaceUnder?.(x, z) ?? "sand";
    let best = -Infinity;
    for (const collider of this.colliders) {
      if (x < collider.min[0] || x > collider.max[0]) continue;
      if (z < collider.min[2] || z > collider.max[2]) continue;
      if (collider.max[1] > best) {
        best = collider.max[1];
        surface = collider.surface;
      }
    }
    return surface;
  }
}
