/**
 * The colliders the level already describes.
 *
 * The manifest carries 27 structures with a position, a size and a yaw, and 119
 * props with a position and a yaw. Every one of them is something the player can
 * walk into, and until this file existed the collision world knew about none of
 * them: it had twelve hand-authored boxes, and those had drifted. The authored
 * `tent_a_body` sits at z 8.5-11.5 while `tent_a` is at z 14.6 — a collider for
 * a tent that moved three metres, which is worse than no collider, because it
 * stops the player in open ground and lets them walk through the tent.
 *
 * So the colliders are generated from the level, and they are generated in the
 * shape a physics engine takes: a centre, three half extents and a rotation.
 * Adding Ammo later replaces the solver and leaves this data alone.
 *
 * Two shapes are deliberately not boxes:
 *
 * - A spoil heap is the one slope the player is meant to be able to climb. As a
 *   box it is a 2.6 m wall; as a ramp it is 18 degrees and walkable, which is
 *   what it is for.
 * - A scaffold and a canopy are frames. Their bounding box would wall off the
 *   part of the camp the player is supposed to walk through, so they get posts.
 */
import type { ColliderSpec, StructureKind, StructureSpec, SurfaceType } from "@echo/shared-contracts";

/** A box in the shape a physics engine consumes, yaw in radians. */
export interface StructureBox {
  readonly id: string;
  readonly centre: readonly [number, number, number];
  readonly halfExtents: readonly [number, number, number];
  readonly yaw: number;
  readonly surface: SurfaceType;
}

/** A walkable slope: a footprint with a height at each end of one axis. */
export interface StructureRamp {
  readonly id: string;
  readonly min: readonly [number, number];
  readonly max: readonly [number, number];
  readonly lowY: number;
  readonly highY: number;
  readonly axis: "x" | "z";
  readonly surface: SurfaceType;
}

export interface StructureCollision {
  readonly boxes: readonly StructureBox[];
  readonly ramps: readonly StructureRamp[];
}

/** How a kind of structure meets a body. */
type Rule =
  | { readonly shape: "solid"; readonly surface: SurfaceType }
  /** A frame: its four corner posts, not its volume. */
  | { readonly shape: "frame"; readonly surface: SurfaceType }
  | { readonly shape: "ramp"; readonly surface: SurfaceType; readonly rises: "away-from-camp" }
  /** A hole in the ground, or a way through one: its sides are generated from the cut. */
  | { readonly shape: "none" };

/**
 * Every structure kind, and what it does to a body.
 *
 * The record is total over `StructureKind` on purpose: a kind added to the
 * manifest without a decision here is a compile error, not a structure the
 * player walks through in silence.
 */
const RULES: Readonly<Record<StructureKind, Rule>> = {
  excavation: { shape: "none" },
  trench: { shape: "none" },
  stairs: { shape: "none" },
  // A line of rope at chest height is something you duck under and step over.
  rope: { shape: "none" },
  revetment: { shape: "solid", surface: "wood" },
  ladder: { shape: "solid", surface: "wood" },
  stake: { shape: "solid", surface: "wood" },
  tent: { shape: "solid", surface: "wood" },
  crate: { shape: "solid", surface: "wood" },
  table: { shape: "solid", surface: "wood" },
  sign: { shape: "solid", surface: "wood" },
  lamp: { shape: "solid", surface: "metal" },
  scaffold: { shape: "frame", surface: "wood" },
  canopy: { shape: "frame", surface: "wood" },
  spoil: { shape: "ramp", surface: "gravel", rises: "away-from-camp" },
};

/** Post cross-section for a frame structure, in metres: a scaffold's own standard. */
const POST = 0.12;

/** Where the camp is, for the one structure whose slope needs a direction. */
const CAMP: readonly [number, number] = [-2.5, 12];

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Rotates a local offset into world axes, the same way the renderer's yaw does. */
const toWorld = (lx: number, lz: number, yaw: number): readonly [number, number] => {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return [lx * cos + lz * sin, -lx * sin + lz * cos];
};

/**
 * The colliders a level's structures present to a body.
 *
 * Positions are the centre of a footprint and the box starts at the structure's
 * own y, which is the convention every builder in the runtime follows and the
 * one the level's authored colliders were written against.
 */
export const structureColliders = (structures: readonly StructureSpec[]): StructureCollision => {
  const boxes: StructureBox[] = [];
  const ramps: StructureRamp[] = [];

  for (const spec of structures) {
    const rule = RULES[spec.kind];
    const [w, h, d] = spec.size;
    const yaw = radians(spec.yaw ?? 0);
    const [px, py, pz] = spec.position;

    if (rule.shape === "none") continue;

    if (rule.shape === "ramp") {
      // The heap rises away from the camp: the face the player meets is the low
      // one, which is the side that is worth walking up.
      const alongX = w >= d;
      // The camp is on one side of the heap, so the low end of the slope is the
      // end nearer the camp: that is the face a player walks up.
      const lowAtMin = alongX ? px > CAMP[0] : pz > CAMP[1];
      ramps.push({
        id: `${spec.id}_slope`,
        min: [px - w / 2, pz - d / 2],
        max: [px + w / 2, pz + d / 2],
        lowY: lowAtMin ? py : py + h,
        highY: lowAtMin ? py + h : py,
        axis: alongX ? "x" : "z",
        surface: rule.surface,
      });
      continue;
    }

    if (rule.shape === "frame") {
      const hx = Math.max(POST / 2, w / 2 - POST / 2);
      const hz = Math.max(POST / 2, d / 2 - POST / 2);
      const corners: ReadonlyArray<readonly [number, number]> = [
        [-hx, -hz],
        [hx, -hz],
        [-hx, hz],
        [hx, hz],
      ];
      corners.forEach(([lx, lz], index) => {
        const [wx, wz] = toWorld(lx, lz, yaw);
        boxes.push({
          id: `${spec.id}_post_${index}`,
          centre: [px + wx, py + h / 2, pz + wz],
          halfExtents: [POST / 2, h / 2, POST / 2],
          yaw,
          surface: rule.surface,
        });
      });
      continue;
    }

    boxes.push({
      id: `${spec.id}_body`,
      centre: [px, py + h / 2, pz],
      halfExtents: [w / 2, h / 2, d / 2],
      yaw,
      surface: rule.surface,
    });
  }

  return { boxes, ramps };
};

/**
 * Which authored colliders a structure has made obsolete.
 *
 * The manifest carries twelve hand-authored boxes beside the structures they
 * describe, and the two drift: `tent_a_body` is at z 8.5-11.5 while `tent_a`
 * moved to z 14.6. Keeping both is worse than keeping neither, because the
 * stale one stops a player in open ground and the live one is not there to stop
 * them at the tent.
 *
 * The rule is coverage, not names: an authored box that a structure's footprint
 * covers is a copy of that structure, whatever it was called. `spoil_body` and
 * `spoil_main` share no id, and the box would stand in the way of the ramp that
 * replaced it.
 */
export interface ColliderAudit {
  readonly kept: readonly ColliderSpec[];
  readonly dropped: readonly { readonly id: string; readonly supersededBy: string }[];
}

/** How much of an authored box a structure must cover before it is a copy of it. */
const SUPERSEDE_COVERAGE = 0.6;

const SAMPLES = 5;

/** True when a point is inside a structure's rotated footprint. */
const inFootprint = (spec: StructureSpec, x: number, z: number): boolean => {
  const yaw = radians(spec.yaw ?? 0);
  const dx = x - spec.position[0];
  const dz = z - spec.position[2];
  const localX = dx * Math.cos(yaw) - dz * Math.sin(yaw);
  const localZ = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  return Math.abs(localX) <= spec.size[0] / 2 && Math.abs(localZ) <= spec.size[2] / 2;
};

export const supersededColliders = (
  structures: readonly StructureSpec[],
  authored: readonly ColliderSpec[],
): ColliderAudit => {
  // A hole generates its walls and nothing else, so it cannot supersede a box
  // that describes something standing in it.
  const solid = structures.filter((spec) => RULES[spec.kind].shape !== "none");
  const kept: ColliderSpec[] = [];
  const dropped: { id: string; supersededBy: string }[] = [];

  for (const collider of authored) {
    // Named after the structure it copies: `tent_b_body` is `tent_b`'s box, and
    // it is two metres from the tent it describes, which coverage alone would
    // not catch.
    const named = solid.find((spec) => collider.id.startsWith(`${spec.id}_`));
    let covering: string | null = named?.id ?? null;
    for (const spec of solid) {
      if (covering !== null) break;
      let inside = 0;
      for (let i = 0; i < SAMPLES; i += 1) {
        for (let j = 0; j < SAMPLES; j += 1) {
          const x = collider.min[0] + ((collider.max[0] - collider.min[0]) * (i + 0.5)) / SAMPLES;
          const z = collider.min[2] + ((collider.max[2] - collider.min[2]) * (j + 0.5)) / SAMPLES;
          if (inFootprint(spec, x, z)) inside += 1;
        }
      }
      if (inside / (SAMPLES * SAMPLES) >= SUPERSEDE_COVERAGE) {
        covering = spec.id;
        break;
      }
    }
    if (covering === null) kept.push(collider);
    else dropped.push({ id: collider.id, supersededBy: covering });
  }

  return { kept, dropped };
};
