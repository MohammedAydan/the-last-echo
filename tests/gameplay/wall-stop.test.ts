/**
 * The player is stopped by the level, and the number says where.
 *
 * A still frame of a figure beside a tent cannot show that the tent stopped it:
 * the figure could be standing in open ground next to a tent that has no
 * collider at all, and the picture would look the same. The proof is the
 * position, and the assertion is the one that matters in both directions — a
 * player who stops at the tent's centre is inside the tent, and one who stops
 * three metres short is stopped by a stale box that is not the tent.
 *
 * `tent_a_body` used to sit at z 8.5-11.5 while `tent_a` is at z 14.6, which is
 * exactly the second failure. This walks the player at the tent and reads where
 * they end up, in the tent's own frame.
 */
import { describe, expect, it } from "vitest";
import { CollisionWorld, IDLE_INPUT, PLAYER_RADIUS, PlayerController, heightOnlyGround } from "@echo/gameplay";
import {
  structureColliders,
  supersededColliders,
  supportAt,
  supportContext,
  temporaryAccess,
  wallColliders,
} from "@echo/support";
import { typedGizaLevel } from "../helpers/repo.js";

const level = typedGizaLevel();
const structures = level.structures ?? [];
const support = supportContext(structures, level.worldBounds);
const generated = structureColliders(structures);
const authored = supersededColliders(structures, level.colliders ?? []).kept;

const ground = heightOnlyGround((x, z) => supportAt(x, z, support), "sand");
const world = new CollisionWorld(
  [
    ...generated.boxes,
    ...authored,
    ...wallColliders(structures).map((box) => ({ id: box.id, min: box.min, max: box.max, surface: "stone" as const })),
    ...temporaryAccess(structures).map((box) => ({ id: box.id, min: box.min, max: box.max, surface: "stone" as const })),
  ],
  ground,
  { ramps: generated.ramps },
);

/** A world point in the structure's own frame, the way the renderer yaws it. */
const local = (yawDegrees: number, centre: readonly [number, number], x: number, z: number): readonly [number, number] => {
  const yaw = (yawDegrees * Math.PI) / 180;
  const dx = x - centre[0];
  const dz = z - centre[1];
  return [dx * Math.cos(yaw) - dz * Math.sin(yaw), dx * Math.sin(yaw) + dz * Math.cos(yaw)];
};

describe("walking into the tent", () => {
  const tent = structures.find((spec) => spec.id === "tent_a");
  const yaw = tent?.yaw ?? 0;
  const centre: readonly [number, number] = [tent?.position[0] ?? 0, tent?.position[2] ?? 0];
  const halfZ = (tent?.size[2] ?? 0) / 2;

  it("stops the player at its face: not at its centre, and not short of it", () => {
    expect(tent).toBeDefined();
    // South of the tent, walking north (+z): yaw 180 turns the controller's
    // forward from -Z to +Z.
    const start: readonly [number, number, number] = [centre[0], ground(centre[0], centre[1] - 6).height, centre[1] - 6];
    const controller = new PlayerController({ world, spawn: start, yaw: Math.PI });
    for (let frame = 0; frame < 240; frame += 1) controller.update(1 / 60, { ...IDLE_INPUT, forward: 1 });

    const [x, , z] = controller.snapshot().position;
    const [localX, localZ] = local(yaw, centre, x, z);
    // Outside the tent: a body inside it would be through the canvas.
    expect(Math.abs(localZ)).toBeGreaterThan(halfZ);
    // And touching it: the capsule's radius is the gap, not a metre of it.
    expect(Math.abs(localZ)).toBeLessThan(halfZ + PLAYER_RADIUS + 0.1);
    expect(Math.abs(localX)).toBeLessThan((tent?.size[0] ?? 0) / 2);
  });
});
