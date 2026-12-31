import { describe, expect, it } from "vitest";
import { FOUNDATION_KINDS } from "@echo/shared-contracts";
import { CUT_PIECES, PIT_FLOOR, PLACEMENTS, STAIR_DROP, STAIR_END_X, STAIR_RIM, STAIR_RISER, STAIR_START_X, STAIR_TREAD, TRENCH_FLOOR } from "./placements.js";
import { keepsInset, labelFor, MIN_INSET, MissingFloorError } from "./foundation.js";
import { createGround, sampleFootprint, type CutSurface } from "@echo/terrain";

/** The floor rectangles, from `floorFor` on the manifest's structures. */
const FLOORS = {
  pit: { x0: 4.64, x1: 19.36, z0: 2.64, z1: 11.36 },
  trench: { x0: -7.45, x1: 2.45, z0: 7.35, z1: 9.65 },
} as const;

describe("the placements", () => {
  it("places thirteen pieces", () => {
    expect(PLACEMENTS).toHaveLength(13);
  });

  it("gives every piece a foundation the schema knows", () => {
    for (const piece of PLACEMENTS) {
      // Read from the contract rather than a list written out here: the day a
      // label is added, this test must ask the schema whether it knows the
      // label, not whether it is one of the four that existed when it was typed.
      expect(FOUNDATION_KINDS).toContain(piece.foundation);
    }
  });

  it("gives every piece an id that will not collide with a prop", () => {
    for (const piece of PLACEMENTS) expect(piece.id.startsWith("masonry_")).toBe(true);
  });

  it("does not float a ground-resting piece above the highest ground under it", () => {
    for (const piece of PLACEMENTS) {
      if (piece.id === "masonry_relief_panel") continue; // mounted on a wall face
      // A stacked piece rests on the course below it, not on the ground: the
      // rule that governs it is that its base sits on the piece it names, which
      // is what the `stacked` label means. Applying the ground rule to it is how
      // this test caught a block recorded 1.3 m above the floor it claimed.
      if (piece.foundation === "stacked") {
        expect(piece.position[1], `${piece.id} claims stacked and sits on the ground`).toBeGreaterThan(piece.surface.highest);
        continue;
      }
      expect(piece.position[1]).toBeLessThanOrEqual(piece.surface.highest + 1e-9);
    }
  });

  it("keeps every cut-floor piece clear of a floor rectangle's edge", () => {
    for (const piece of CUT_PIECES) {
      if (piece.id === "masonry_stairs_pit_w") continue; // runs through the wall by design
      if (piece.id === "masonry_relief_panel") continue; // mounted, not standing
      // Its back is the cut wall's face at z 2.64, by design: the wall is the back
      // of the wall. Its base was sampled on a footprint 0.10 m inside that edge,
      // which is the rule this test exists to keep.
      if (piece.id === "masonry_casing_lower") continue;
      const [x0, z0, x1, z1] = piece.footprint;
      const inside = keepsInset(x0, z0, x1, z1, FLOORS.pit) || keepsInset(x0, z0, x1, z1, FLOORS.trench);
      expect(inside, `${piece.id} straddles a floor edge`).toBe(true);
    }
  });

  it("puts the stairs through the west wall's access gap, not against it", () => {
    const stairs = PLACEMENTS.find((piece) => piece.id === "masonry_stairs_pit_w");
    expect(stairs).toBeDefined();
    const [, z0, , z1] = stairs!.footprint;
    expect(z0).toBeGreaterThan(3.75);
    expect(z1).toBeLessThan(5.45);
  });

  it("divides what the notch leaves into six risers a player can climb", () => {
    // The flight used to make the whole drop from the rim, twelve risers of 0.216.
    // The plateau is cut now and the notch does the first 1.28 m of the descent, so
    // the stairs take over at the notch head and make the remaining 1.52 m.
    expect(STAIR_RISER).toBeCloseTo(STAIR_DROP / 6, 9);
    expect(STAIR_RISER).toBeGreaterThan(0.2);
    expect(STAIR_RISER).toBeLessThan(0.35); // STEP_HEIGHT
    // Six risers and seven treads: the seventh is the pit floor a player steps
    // onto, which is why the run is the notch's 1.867 m and not six treads.
    expect(STAIR_TREAD * 7).toBeCloseTo(STAIR_END_X - STAIR_START_X, 3);
  });
});

describe("MIN_INSET", () => {
  it("is the 0.10 m the mudbrick wall moved by", () => {
    expect(MIN_INSET).toBe(0.1);
  });
});

/**
 * The ground the kit was measured against, rebuilt from the two cuts and their
 * floors. `covers` is the floor rectangle, not the cut: a cut with no floor
 * rectangle under a point is the void `cut-no-floor` reports, and that is the
 * case the next test needs to be able to produce.
 */
const CUTS = [
  { x0: 3, x1: 21, z0: 1, z1: 13 },
  { x0: -8, x1: 3, z0: 6.8, z1: 10.2 },
] as const;

const FLOOR_SURFACES: readonly CutSurface[] = [
  { covers: (x, z) => x > 4.64 && x < 19.36 && z > 2.64 && z < 11.36, height: () => PIT_FLOOR },
  { covers: (x, z) => x > -7.45 && x < 2.45 && z > 7.35 && z < 9.65, height: () => TRENCH_FLOOR },
];

const groundWith = (surfaces: readonly CutSurface[]) =>
  createGround({ bounds: { x: 800, z: 120 }, cuts: CUTS, surfaces });

describe("every placement against the ground the kit was measured on", () => {
  it("labels all thirteen pieces without hitting the void refusal", () => {
    const ground = groundWith(FLOOR_SURFACES);
    for (const piece of PLACEMENTS) {
      const [x0, z0, x1, z1] = piece.footprint;
      const sampled = sampleFootprint(ground, x0, z0, x1, z1);
      expect(() => labelFor(sampled, [PIT_FLOOR, TRENCH_FLOOR]), piece.id).not.toThrow();
    }
  });

  // The proof that the refusal bites on real placements and not only on a
  // fixture: take the pit's floor away and the pieces that stand in the pit must
  // fail by name rather than quietly acquiring the ledge band's label.
  it("refuses the pit's pieces when the pit's floor is not registered", () => {
    const ground = groundWith([FLOOR_SURFACES[1]!]);
    const heightless = PLACEMENTS.filter((piece) => {
      const [x0, z0, x1, z1] = piece.footprint;
      return sampleFootprint(ground, x0, z0, x1, z1).lowest === null;
    });
    expect(heightless.length).toBeGreaterThan(0);
    for (const piece of heightless) {
      const [x0, z0, x1, z1] = piece.footprint;
      expect(() => labelFor(sampleFootprint(ground, x0, z0, x1, z1), [PIT_FLOOR, TRENCH_FLOOR]), piece.id).toThrow(
        MissingFloorError,
      );
    }
  });

  // The other half of the distinction, and the one that decides the guard: the
  // pit stair samples the ledge band, which the ground reports as `cut-no-floor`
  // because the model registers floors and not ledges. It still stands on the pit
  // floor, so it still has a height to be labelled from, and it must keep the
  // label it has rather than being refused with the true void.
  it("keeps the pit stair's authored foundation, which the notch now decides", () => {
    const stair = PLACEMENTS.find((piece) => piece.id === "masonry_stairs_pit_w");
    expect(stair).toBeDefined();
    // The flight sits in the notch cut into the plateau, and this ground model
    // does not carry the notch: its samples see plateau and ledge where the stairs
    // are, so the label is authored rather than derived from them. That is the
    // honest state until the notch is in the terrain model — at which point the
    // corridor reports the notch's own floor and the sample agrees with the label.
    expect(stair!.foundation).toBe("cut-floor");
    expect(stair!.surface.lowest).toBeCloseTo(PIT_FLOOR - 0.3, 3);
    expect(stair!.surface.highest).toBeCloseTo(STAIR_RIM, 3);
  });
});
