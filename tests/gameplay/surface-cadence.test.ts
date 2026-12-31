/**
 * The body agrees with the sound about the surface.
 *
 * The takes say sand and gravel are different - measured, sand's spectral
 * centroid is 2544 Hz against gravel's 4708 - while the stride was 0.78 m on
 * every surface, so the player crossed sand and gravel at exactly the same
 * cadence. These tests hold the cadence to the surface, and hold it inside the
 * range that keeps movement feeling like movement.
 */
import { describe, expect, it } from "vitest";
import {
  CollisionWorld,
  IDLE_INPUT,
  PlayerController,
  STRIDE_WALK,
  REACHABLE_SURFACES,
  SURFACE_STRIDE_SCALE,
  strideScaleFor,
  type PlayerInput,
  type SurfaceType,
} from "@echo/gameplay";

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({ ...IDLE_INPUT, ...overrides });

/** Walk in a straight line over one surface for `seconds` and count the plants. */
const cadence = (surface: SurfaceType, seconds: number): { plants: number; surfaces: string[] } => {
  const world = new CollisionWorld([], () => 0, () => surface);
  const controller = new PlayerController({ world, spawn: [0, 0, 0], yaw: 0 });
  let plants = 0;
  const surfaces: string[] = [];
  for (let frame = 0; frame < seconds * 60; frame += 1) {
    const step = controller.update(1 / 60, input({ forward: 1 }));
    if (step !== null) {
      plants += 1;
      surfaces.push(step.surface);
    }
  }
  return { plants, surfaces };
};

describe("surface cadence", () => {
  it("has a scale for every reachable surface, and none outside the movement range", () => {
    for (const surface of REACHABLE_SURFACES) {
      const scale = strideScaleFor(surface);
      expect(scale, surface).toBeGreaterThanOrEqual(0.93);
      expect(scale, surface).toBeLessThanOrEqual(1.08);
    }
  });

  it("has no scale for a surface the game cannot put under a foot", () => {
    // Water, mud and debris have takes and no route: no ground kind produces
    // one and no collider carries one. A table entry for them would be a state
    // nobody can reach, and handling an unreachable state is how a default gets
    // written.
    for (const surface of ["water", "mud", "debris"] as const) {
      expect(() => strideScaleFor(surface), surface).toThrow(/no stride scale/);
    }
  });

  it("throws rather than defaulting for a surface it does not know", () => {
    expect(() => strideScaleFor("lava" as SurfaceType)).toThrow(/no stride scale/);
  });

  it("takes fewer, longer steps on sand than on gravel", () => {
    const sand = cadence("sand", 6);
    const gravel = cadence("gravel", 6);
    expect(sand.plants).toBeGreaterThan(4);
    expect(sand.plants).toBeLessThan(gravel.plants);
    // The ratio is the scale ratio, not a coincidence: cadence is 1 / stride.
    expect(sand.plants / gravel.plants).toBeCloseTo(SURFACE_STRIDE_SCALE.gravel / SURFACE_STRIDE_SCALE.sand, 1);
  });

  it("steps fastest on the surface with the shortest take", () => {
    // Metal's walk takes run 168 ms against rubble's 450, and the cadence follows.
    const metal = cadence("metal", 6);
    const rubble = cadence("rubble", 6);
    expect(metal.plants).toBeGreaterThan(rubble.plants);
  });

  it("reports the surface it stepped on", () => {
    const { surfaces } = cadence("gravel", 4);
    expect(surfaces.length).toBeGreaterThan(0);
    for (const surface of surfaces) expect(surface).toBe("gravel");
  });

  it("keeps the base stride as the reference for every surface", () => {
    // A surface must not turn into a speed change: the fastest scale is metal's
    // and it is still a walk stride, not a run.
    const widest = Math.max(...REACHABLE_SURFACES.map((surface) => strideScaleFor(surface) * STRIDE_WALK));
    expect(widest).toBeLessThan(0.9);
  });
});
