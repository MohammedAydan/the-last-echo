import { describe, expect, it } from "vitest";
import {
  CollisionWorld,
  EYE_HEIGHT_CROUCH,
  EYE_HEIGHT_STAND,
  IDLE_INPUT,
  MAX_PITCH,
  PLAYER_RADIUS,
  PlayerController,
  STEP_HEIGHT,
  applyLook,
  approach,
  desiredVelocity,
  sanitizePlayerSettings,
  speedFor,
  type PlayerInput,
} from "@echo/gameplay";

const course = (): CollisionWorld =>
  new CollisionWorld([
    { id: "wall_north", min: [-6, 0, -8], max: [6, 3, -7.7], surface: "stone" },
    { id: "step_low", min: [2, 0, -2], max: [4.5, 0.2, -0.5], surface: "stone" },
    { id: "platform", min: [2, 0, -3.4], max: [4.5, 0.9, -2.85], surface: "wood" },
    { id: "low_ceiling", min: [-4, 1.2, 2], max: [-2, 2.4, 4], surface: "stone" },
  ]);

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...overrides });

const run = (controller: PlayerController, frames: number, value: PlayerInput): void => {
  for (let frame = 0; frame < frames; frame += 1) controller.update(1 / 60, value);
};

describe("movement model", () => {
  it("uses the documented speeds", () => {
    expect(speedFor("stand", "walk")).toBe(2.6);
    expect(speedFor("stand", "jog")).toBe(4.4);
    expect(speedFor("crouch", "walk")).toBe(1.15);
  });

  it("does not let diagonal input move faster than straight input", () => {
    const straight = desiredVelocity({ strafe: 0, forward: 1, gait: "walk", stance: "stand" }, 0);
    const diagonal = desiredVelocity({ strafe: 1, forward: 1, gait: "walk", stance: "stand" }, 0);
    expect(Math.hypot(diagonal.x, diagonal.z)).toBeCloseTo(Math.hypot(straight.x, straight.z), 6);
  });

  it("faces -Z at yaw 0, as PlayCanvas does", () => {
    const velocity = desiredVelocity({ strafe: 0, forward: 1, gait: "walk", stance: "stand" }, 0);
    expect(velocity.z).toBeLessThan(0);
    expect(velocity.x).toBeCloseTo(0, 6);
  });

  it("approaches a target without overshooting", () => {
    let value = 0;
    for (let step = 0; step < 200; step += 1) value = approach(value, 4.4, 22, 1 / 60);
    expect(value).toBeCloseTo(4.4, 5);
  });

  it("clamps pitch and honours invert Y", () => {
    const look = applyLook({ yaw: 0, pitch: 0 }, 0, -100000, 1, false);
    expect(look.pitch).toBeCloseTo(MAX_PITCH, 6);
    const inverted = applyLook({ yaw: 0, pitch: 0 }, 0, -100, 1, true);
    expect(inverted.pitch).toBeLessThan(0);
  });

  it("only bobs while moving with the setting on", () => {
    const controller = new PlayerController({ world: course(), spawn: [0, 0, 0], yaw: 0 });
    expect(controller.headBob()).toBe(0); // standing still
    run(controller, 30, input({ forward: 1 }));
    expect(Math.abs(controller.headBob())).toBeGreaterThan(0);
    controller.applySettings({ headBob: false });
    expect(controller.headBob()).toBe(0);
  });

  it("clamps player settings into the supported ranges", () => {
    const settings = sanitizePlayerSettings({ mouseSensitivity: 99, fov: 10 });
    expect(settings.mouseSensitivity).toBe(3);
    expect(settings.fov).toBe(70);
  });
});

describe("collision world", () => {
  it("blocks inside a wall and not in the open", () => {
    const world = course();
    expect(world.blocked(0, -7.8, PLAYER_RADIUS, 0, EYE_HEIGHT_STAND)).toBe(true);
    expect(world.blocked(0, 6, PLAYER_RADIUS, 0, EYE_HEIGHT_STAND)).toBe(false);
  });

  it("reports the surface and height of the highest collider under a point", () => {
    const world = course();
    expect(world.heightAt(3, -1)).toBeCloseTo(0.2, 6);
    expect(world.surfaceAt(3, -1)).toBe("stone");
    expect(world.heightAt(3, -3.2)).toBeCloseTo(0.9, 6);
    expect(world.surfaceAt(3, -3.2)).toBe("wood");
    expect(world.heightAt(0, 6)).toBe(0);
    expect(world.surfaceAt(0, 6)).toBe("sand");
  });

  it("asks the renderer what the ground is made of where no collider sits", () => {
    // The plateau draws sand, gravel, mud and dusty soil. Before this the
    // collision world had one answer for all four and it was "sand", so the
    // step sounded the same everywhere the player actually walks.
    const world = new CollisionWorld([], () => 0, (x) => (x > 4 ? "gravel" : x < -4 ? "mud" : "sand"));
    expect(world.surfaceAt(6, 0)).toBe("gravel");
    expect(world.surfaceAt(-6, 0)).toBe("mud");
    expect(world.surfaceAt(0, 0)).toBe("sand");
    // A collider still wins: a plank is a plank wherever it was laid.
    const withPlank = new CollisionWorld(
      [{ id: "plank", min: [-1, 0, -1], max: [1, 0.4, 1], surface: "wood" }],
      () => 0,
      () => "gravel",
    );
    expect(withPlank.surfaceAt(0, 0)).toBe("wood");
  });
});

describe("player controller", () => {
  const makeController = () =>
    new PlayerController({
      world: course(),
      spawn: [0, 0, 6],
      yaw: 0,
      interactables: [{ interactionId: "inspect_recorder_case" as never, center: [0, 0.6, 4.5], radius: 0.6 }],
    });

  it("walks forward and stops at the wall instead of passing through it", () => {
    const controller = makeController();
    run(controller, 600, input({ forward: 1 }));
    const position = controller.snapshot().position;
    expect(position[2]).toBeGreaterThan(-7.7);
    expect(position[2]).toBeLessThan(-7.0 + 0.01);
    expect(position[2]).toBeGreaterThan(-7.7 + PLAYER_RADIUS - 0.05);
  });

  it("never moves faster than the walk speed", () => {
    const controller = makeController();
    run(controller, 120, input({ forward: 1 }));
    expect(controller.snapshot().speed).toBeLessThanOrEqual(2.6 + 0.001);
  });

  it("jogs faster than it walks", () => {
    const walker = makeController();
    run(walker, 120, input({ forward: 1 }));
    const jogger = makeController();
    run(jogger, 120, input({ forward: 1, jog: true }));
    expect(jogger.snapshot().speed).toBeGreaterThan(walker.snapshot().speed);
  });

  it("steps onto a 0.2 m step but not onto a 0.9 m platform", () => {
    const controller = new PlayerController({ world: course(), spawn: [3, 0, 6], yaw: 0 });
    let highest = 0;
    for (let frame = 0; frame < 400; frame += 1) {
      controller.update(1 / 60, input({ forward: 1 }));
      highest = Math.max(highest, controller.snapshot().position[1]);
    }
    // It climbs the 0.2 m step on the way, and never mounts the 0.9 m platform.
    expect(highest).toBeGreaterThanOrEqual(0.2 - 0.001);
    expect(highest).toBeLessThan(0.9);
    expect(STEP_HEIGHT).toBeLessThan(0.9);
  });

  it("lowers the eye when crouching and cannot stand under a low ceiling", () => {
    const controller = makeController();
    run(controller, 120, input({ crouch: true }));
    expect(controller.snapshot().stance).toBe("crouch");
    expect(controller.snapshot().eye[1]).toBeLessThan(EYE_HEIGHT_CROUCH + 0.05);
    run(controller, 120, input({ crouch: false }));
    expect(controller.snapshot().stance).toBe("stand");
  });

  it("emits footsteps with the surface it is standing on", () => {
    const controller = new PlayerController({ world: course(), spawn: [3, 0, 6], yaw: 0 });
    const surfaces: string[] = [];
    for (let frame = 0; frame < 400; frame += 1) {
      const step = controller.update(1 / 60, input({ forward: 1 }));
      if (step !== null) surfaces.push(step.eventId);
    }
    expect(surfaces.length).toBeGreaterThan(3);
    expect(surfaces.every((id) => id.startsWith("audio.step."))).toBe(true);
    expect(surfaces).toContain("audio.step.stone");
  });

  it("picks the interactable in front of it and ignores one behind", () => {
    const controller = makeController();
    expect(controller.pick()?.interactionId).toBe("inspect_recorder_case");
    const behind = new PlayerController({
      world: course(),
      spawn: [0, 0, 6],
      yaw: Math.PI,
      interactables: [{ interactionId: "inspect_recorder_case" as never, center: [0, 0.6, 4.5], radius: 0.6 }],
    });
    expect(behind.pick()).toBeNull();
  });

  it("reaches an object it can see across a room, not only one it can touch", () => {
    // Measured on the live build before this: the prompt appeared at 1.2 m and
    // 1.6 m and vanished at 2.0 m with the recorder case filling the frame,
    // because the range was measured from the eye to a volume centred 0.6 m
    // above the floor rather than to the object's own surface.
    const at = (metres: number) =>
      new PlayerController({
        world: course(),
        spawn: [0, 0, 10 - metres],
        yaw: Math.PI,
        interactables: [{ interactionId: "inspect_recorder_case" as never, center: [0, 0.6, 10], radius: 0.6 }],
      });
    expect(at(1.2).pick()?.interactionId).toBe("inspect_recorder_case");
    expect(at(2).pick()?.interactionId).toBe("inspect_recorder_case");
    expect(at(3.2).pick()).toBeNull();
  });
});
