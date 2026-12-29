import { describe, expect, it } from "vitest";
import { FOUNDATION_KINDS } from "@echo/shared-contracts";
import { CUT_PIECES, PLACEMENTS, STAIR_DROP, STAIR_RISER } from "./placements.js";
import { keepsInset, MIN_INSET } from "./foundation.js";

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

  it("divides the measured drop into twelve risers a player can climb", () => {
    expect(STAIR_RISER).toBeCloseTo(STAIR_DROP / 12, 9);
    expect(STAIR_RISER).toBeGreaterThan(0.2);
    expect(STAIR_RISER).toBeLessThan(0.35); // STEP_HEIGHT
  });
});

describe("MIN_INSET", () => {
  it("is the 0.10 m the mudbrick wall moved by", () => {
    expect(MIN_INSET).toBe(0.1);
  });
});
