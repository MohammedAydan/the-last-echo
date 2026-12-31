/**
 * The one place the player's collision world is assembled.
 *
 * It is here, rather than inside `player-runtime`, because a test that builds its
 * own world is a test that can disagree with the game and still pass: one suite
 * walked through `boulder_01` to z 12.17 while another stopped the player at
 * z 7.79 against the same rock, because the first one built a world from the
 * structures and the cuts and forgot the props. A test world that differs from
 * the real one is the same defect as a collider that differs from the level, one
 * layer up.
 *
 * So the runtime and the tests both call this, and the parts it assembles are
 * named in the result, so a test can assert what it is standing on:
 *
 *  - the level's structures, generated from the manifest (boxes with yaw, four
 *    posts for a frame, a ramp for a heap);
 *  - the props, from the size `build:prop-bounds` measured on each asset's GLB;
 *  - whatever the manifest still authors that no structure describes (audited,
 *    so a stale copy of a structure is dropped rather than kept as a second
 *    opinion);
 *  - the walls of every cut, generated from the cut rectangle;
 *  - the temporary way into the pit.
 */
import { CollisionWorld, type ColliderShape, type RampCollider } from "@echo/gameplay";
import { entityPiece } from "@echo/masonry";
import type { SurfaceType } from "@echo/shared-contracts";
import type { ColliderSpec, StructureSpec } from "@echo/shared-contracts";
import {
  mergeStackedBags,
  propBoxColliders,
  restingY,
  structureColliders,
  supersededColliders,
  temporaryAccess,
  wallColliders,
  type PlacedProp,
} from "@echo/support";

/** A prop as the level places it, with the size its asset was measured at. */
export interface PlacedPropInput extends PlacedProp {}

export interface PlayerWorldInput {
  readonly structures: readonly StructureSpec[];
  readonly colliders: readonly ColliderSpec[];
  readonly props: readonly PlacedPropInput[];
  /** The surface under a point: the one the props rest on and the player walks on. */
  readonly ground: (x: number, z: number) => number;
  /** What the renderer draws at a point, for the footstep. */
  readonly surface?: (x: number, z: number) => SurfaceType;
}

export interface PlayerWorld {
  readonly world: CollisionWorld;
  readonly counts: {
    readonly structures: number;
    readonly ramps: number;
    readonly props: number;
    readonly authored: number;
    readonly walls: number;
    readonly access: number;
    readonly steppableProps: number;
    /** Boxes the masonry kit measured for the pieces the level places. */
    readonly kit: number;
    readonly unmeasuredProps: number;
    readonly mergedWalls: number;
    readonly total: number;
    /** Generated structure colliders per kind, so a report can say what came from where. */
    readonly byKind: Readonly<Record<string, number>>;
  };
  /** Authored boxes a structure replaced, with what replaced each. */
  readonly dropped: readonly { readonly id: string; readonly supersededBy: string }[];
}

export const buildPlayerWorld = (input: PlayerWorldInput): PlayerWorld => {
  const structureCollision = structureColliders(input.structures);

  // An authored box that a structure's footprint covers is a stale copy of that
  // structure, not a second opinion: `tent_a_body` sits over the trench while
  // `tent_a` is three metres away, so keeping both puts a wall where there is no
  // tent and leaves the tent itself walkable.
  const audit = supersededColliders(input.structures, input.colliders);
  const authored = audit.kept.map((collider) => ({
    id: collider.id,
    min: collider.min,
    max: collider.max,
    surface: collider.surface,
  }));
  // A cut is a hole with a floor and sides. The floor comes from the structure
  // rectangle through the ground function; the sides are generated from the same
  // rectangle here, so a new excavation cannot be dug without walls.
  const walls = wallColliders(input.structures).map((box) => ({
    id: box.id,
    min: box.min,
    max: box.max,
    surface: "stone" as const,
  }));
  // A temporary way down into the excavation until the stone stairs land. It is
  // generated from the level's own structure rectangle and it disappears on its
  // own the moment the level contains the real stairs.
  const access = temporaryAccess(input.structures).map((box) => ({
    id: box.id,
    min: box.min,
    max: box.max,
    surface: "stone" as const,
  }));
  // A kit piece is not a prop: it has no GLB, no measured prop bounds and no
  // registry row. The kit measured its own boxes when it built the geometry, so
  // they come from there - the same boxes the renderer draws, which is the only
  // way a player can see a wall and be stopped by it.
  const kitBoxes: ColliderShape[] = [];
  for (const prop of input.props) {
    const piece = entityPiece(prop.id);
    if (piece === undefined) continue;
    piece.colliders.forEach((box, index) => {
      kitBoxes.push({ id: `kit:${prop.id}:${index}`, min: box.min, max: box.max, surface: "stone" });
    });
  }
  const propInput = input.props.filter((prop) => entityPiece(prop.id) === undefined);

  // Props are colliders too, from the size each asset's GLB was measured at. The
  // base of a prop is the surface it stands on, not the manifest's y, which is an
  // offset above it: the same rule the renderer places them by.
  const propCollision = propBoxColliders(
    propInput.map((prop) => ({
      ...prop,
      position: [
        prop.position[0],
        restingY(prop.position[1], input.ground(prop.position[0], prop.position[2])),
        prop.position[2],
      ] as const,
    })),
  );

  // What each kind of structure contributed, counted from the ids the generator
  // gave them, so a report does not have to regenerate the set to describe it.
  const byKind: Record<string, number> = {};
  for (const spec of input.structures) {
    const count =
      structureCollision.boxes.filter((box) => box.id.startsWith(`${spec.id}_`)).length
      + structureCollision.ramps.filter((ramp) => ramp.id.startsWith(`${spec.id}_`)).length;
    if (count > 0) byKind[spec.kind] = (byKind[spec.kind] ?? 0) + count;
  }

  // The bags that are individually steppable can still be a wall together: the
  // revetment at the pit's rim is three courses of a 0.15 m bag and stops nobody
  // until the courses are merged. The merge is a height field, so a heap stays a
  // heap and only stacked ground over an area becomes a wall.
  const steppable = propInput.filter((prop) => {
    // Sandbags only. The merge is a height field, so any cluster of low props
    // qualifies: three crates and a jug in the camp clearing were being merged
    // into a second "wall" and given a collider nobody authored. A crate is a
    // box you step over, not a course of bags.
    if (!prop.assetId.includes("sandbag")) return false;
    // `bounds` is a collider measurement, not a description of the geometry: for a
    // character it is the body without its bind-pose arms, because that is the room
    // the thing takes up. A character placed as a prop still may want a collider
    // authored by hand - this field is a reasonable default, not a decision about
    // how the player meets it.
    const bounds = prop.bounds;
    if (bounds === undefined) return false;
    const scale = Number.isFinite(prop.scale) && prop.scale > 0 ? prop.scale : 1;
    return bounds[1] * scale <= 0.35;
  });
  const wallsMerged = mergeStackedBags(
    steppable.map((prop) => ({
      ...prop,
      position: [
        prop.position[0],
        restingY(prop.position[1], input.ground(prop.position[0], prop.position[2])),
        prop.position[2],
      ] as const,
    })),
    { ground: input.ground },
  );

  const boxes: readonly ColliderShape[] = [
    ...structureCollision.boxes,
    ...propCollision.boxes,
    ...authored,
    ...walls,
    ...access,
    ...wallsMerged.map((wall) => ({ id: wall.id, min: wall.min, max: wall.max, surface: wall.surface })),
    ...kitBoxes,
  ];
  const ramps: readonly RampCollider[] = structureCollision.ramps;

  return {
    world: new CollisionWorld(boxes, input.ground, input.surface, { ramps }),
    counts: {
      structures: structureCollision.boxes.length,
      ramps: ramps.length,
      props: propCollision.boxes.length,
      authored: authored.length,
      walls: walls.length,
      access: access.length,
      kit: kitBoxes.length,
      steppableProps: propCollision.skipped.filter((entry) => entry.reason === "steppable").length,
      unmeasuredProps: propCollision.skipped.filter((entry) => entry.reason === "unmeasured").length,
      mergedWalls: wallsMerged.length,
      total: boxes.length,
      byKind,
    },
    dropped: audit.dropped,
  };
};
