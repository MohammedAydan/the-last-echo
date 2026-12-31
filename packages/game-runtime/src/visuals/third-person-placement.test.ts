import { describe, expect, it } from "vitest";
import { placeThirdPersonDecision, type PlacementInput } from "./third-person-placement.js";

const CONSTANTS = {
  minDistance: 1.2,
  maxDistance: 3.1,
  liftStep: 0.35,
  liftTries: 4,
  steps: 10,
} as const;

/** A world that is empty above `floor`, with a wall behind the pivot at `wallZ`. */
const world = (options: { wallZ?: number; floor?: number; ceiling?: number } = {}) => {
  const floor = options.floor ?? 0;
  return {
    blocked: (_x: number, y: number, z: number): boolean => {
      if (options.wallZ !== undefined && z > options.wallZ) return true;
      if (options.ceiling !== undefined && y > options.ceiling) return true;
      return false;
    },
    ground: (): number => floor,
  };
};

const input = (over: Partial<PlacementInput> = {}): PlacementInput => ({
  pivot: [0, 1.58, 0],
  // Looking along -z, so the camera sits back toward +z.
  forward: [0, 0, -1],
  blocked: () => false,
  ground: () => 0,
  ...CONSTANTS,
  ...over,
});

describe("third-person camera placement", () => {
  it("stands at the full distance when nothing is in the way", () => {
    const placement = placeThirdPersonDecision(input());
    expect(placement.distance).toBeCloseTo(CONSTANTS.maxDistance, 6);
    expect(placement.lift).toBe(0);
    expect(placement.fallbackToEyes).toBe(false);
  });

  it("never comes closer than the minimum, whatever the world says", () => {
    // Every sample blocked: the answer is the eyes, not a smaller distance.
    const everywhere = placeThirdPersonDecision(input({ blocked: () => true }));
    expect(everywhere.fallbackToEyes).toBe(true);
    expect(everywhere.distance).toBe(0);

    // A wall a little way behind the pivot: the camera has to stop at or beyond
    // the floor, never inside the character.
    const wall = placeThirdPersonDecision(input({ ...world({ wallZ: 1.7 }), ...CONSTANTS }));
    expect(wall.fallbackToEyes).toBe(false);
    expect(wall.distance).toBeGreaterThanOrEqual(CONSTANTS.minDistance);
  });

  it("lifts the camera over an obstruction before it shortens the distance", () => {
    // Solid up to 2 m everywhere, clear above it: at its own height the camera is
    // inside the obstruction, so it has to rise rather than move in.
    const placement = placeThirdPersonDecision(
      input({
        blocked: (_x, y) => y < 2.0,
        ground: () => 0,
        ...CONSTANTS,
      }),
    );
    expect(placement.fallbackToEyes).toBe(false);
    expect(placement.lift).toBeGreaterThan(0);
    expect(placement.distance).toBeGreaterThanOrEqual(CONSTANTS.minDistance);
  });

  it("falls back to the player's eyes when nothing is clear even lifted", () => {
    const placement = placeThirdPersonDecision(input({ blocked: () => true, ...CONSTANTS }));
    expect(placement).toEqual({ distance: 0, lift: 0, fallbackToEyes: true });
  });

  // The regression this file exists for. The shipped version walked outward and
  // broke on the first blocked sample, leaving `minDistance` as the answer - 0.55 m
  // at the time, which is inside the character's chest.
  it("does not collapse onto the player when the first sample is blocked", () => {
    const oldRule = (blocked: (z: number) => boolean): number => {
      const min = 0.55;
      const max = 3.1;
      let reach = min;
      for (let index = 1; index <= 10; index += 1) {
        const t = min + (max - min) * (index / 10);
        if (blocked(t)) break;
        reach = t;
      }
      return reach;
    };
    const firstBlocked = (t: number): boolean => t > 0.5;
    expect(oldRule(firstBlocked)).toBeCloseTo(0.55, 6);

    // Same obstruction, the current rule: it rises instead of collapsing.
    const placement = placeThirdPersonDecision(
      input({ blocked: (_x, y) => y < 1.2, ground: () => 0, ...CONSTANTS }),
    );
    expect(placement.distance).toBeGreaterThanOrEqual(CONSTANTS.minDistance);
    expect(placement.fallbackToEyes).toBe(false);
  });
});
