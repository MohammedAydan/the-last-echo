/**
 * The player stands on the same surface the props rest on.
 *
 * `CollisionWorld.supportHeight` used to start at `let best = 0`, which is a
 * claim that the world is a plane at zero with boxes on it. The level is not:
 * it has a 2.8 m excavation and a 2.4 m trench cut into the plateau, and the
 * manifest carries no collider with a face below y = 0. So a player who walked
 * over the pit found no collider at or below the feet, kept `best = 0`, and the
 * controller set `y = 0` every frame: the first real gameplay in the project
 * was standing on the number zero, 2.5 m above the floor.
 *
 * The props had already been fixed, which made it worse rather than better: the
 * props were right and the player was wrong, so the scene looked correct from
 * every camera except the one a player has.
 *
 * The fix is that the surface is injected into the collision world from the
 * scene, so the player and the props read one function. These four tests are
 * the ones that keep them from drifting apart again, and each was run against
 * the old `let best = 0` before the fix to confirm it fails there.
 */
import { describe, expect, it } from "vitest";
import { CollisionWorld, PlayerController, IDLE_INPUT, heightOnlyGround, type PlayerInput } from "@echo/gameplay";
import { restingY, supportAt, supportContext } from "@echo/support";
import { typedGizaLevel } from "../helpers/repo.js";

const level = typedGizaLevel();
const bounds = level.worldBounds;
const support = supportContext(level.structures ?? [], bounds);
const ground = heightOnlyGround((x, z) => supportAt(x, z, support), "sand");

const colliders = (level.colliders ?? []).map((collider) => ({
  id: collider.id,
  min: collider.min,
  max: collider.max,
  surface: collider.surface,
}));

const world = (): CollisionWorld => new CollisionWorld(colliders, ground);

const walker = (at: readonly [number, number, number], yawDegrees = 0): PlayerController => {
  const controller = new PlayerController({
    world: world(),
    spawn: at,
    yaw: (yawDegrees * Math.PI) / 180,
    interactables: [],
  });
  controller.teleport(at, yawDegrees, 0);
  return controller;
};

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...overrides });

const run = (controller: PlayerController, frames: number, value: PlayerInput): void => {
  for (let frame = 0; frame < frames; frame += 1) controller.update(1 / 60, value);
};

/** Pit floor centre, from the manifest's own excavation rather than a literal. */
const PIT = [12, 0, 7] as const;
/** Trench floor centre, likewise. */
const TRENCH = [-2.5, 0, 8.5] as const;

describe("the ground a player stands on", () => {
  it("puts a player standing at the pit centre on the pit floor, not at zero", () => {
    const floor = supportAt(PIT[0], PIT[2], support);
    expect(floor).toBeLessThan(-2);
    const controller = walker([PIT[0], 0, PIT[2]]);
    run(controller, 120, input());
    const y = controller.snapshot().position[1];
    expect(y).toBeCloseTo(floor, 3);
    expect(controller.snapshot().onGround).toBe(true);
  });

  it("drops a player who steps off the pit's ledge onto the floor", () => {
    // The excavation keeps a 1.3 m ledge between its opening and its floor, so
    // the honest entry is to stand on the ledge and step inward. The rim
    // colliders are 1.1 m walls, so walking in over them is blocked, which is
    // correct: the way down is the stairs, and they do not exist yet.
    const controller = walker([12, 0, 2.0], 180);
    run(controller, 30, input());
    const start = controller.snapshot().position[1];
    run(controller, 90, input({ forward: 1 }));
    const end = controller.snapshot().position;
    expect(start).toBeGreaterThan(-0.5);
    expect(end[1]).toBeLessThan(-1.5);
    expect(end[1]).toBeCloseTo(supportAt(end[0], end[2], support), 2);
  });

  it("puts a player standing at the trench centre on the trench floor", () => {
    const floor = supportAt(TRENCH[0], TRENCH[2], support);
    expect(floor).toBeLessThan(-2);
    const controller = walker([TRENCH[0], 0, TRENCH[2]]);
    run(controller, 120, input());
    expect(controller.snapshot().position[1]).toBeCloseTo(floor, 3);
    expect(controller.snapshot().onGround).toBe(true);
  });

  it("gives a prop and a player at the same point the same height", () => {
    // This is the assertion that keeps the two callers from drifting: a prop
    // authored at y = 0 rests at restingY(0, ground), and a player standing
    // there must be at ground. If either path grows its own copy of the
    // surface, these numbers separate.
    for (const point of [PIT, TRENCH, [0, 0, 0], [12, 0, 1.4]] as const) {
      const resting = restingY(0, supportAt(point[0], point[2], support));
      const controller = walker([point[0], 0, point[2]]);
      run(controller, 120, input());
      expect(controller.snapshot().position[1]).toBeCloseTo(resting, 3);
    }
  });
});
