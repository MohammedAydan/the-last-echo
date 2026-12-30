import { describe, expect, it } from "vitest";
import { GROUND_KINDS, SURFACE_FOR_GROUND, surfaceForGround } from "@echo/gameplay";
import { audioEventDefinition } from "@echo/shared-contracts";

describe("ground kind to surface", () => {
  it("maps every renderer ground kind the game declares, and nothing else", () => {
    expect(Object.keys(SURFACE_FOR_GROUND).sort()).toEqual([...GROUND_KINDS].sort());
  });

  it("gives every mapped surface a step take that exists", () => {
    const silent = GROUND_KINDS.filter((kind) => audioEventDefinition(`audio.step.${SURFACE_FOR_GROUND[kind]}` as never) === undefined);
    // A surface with no take is silence, not a wrong sound: silence is the
    // better failure because it is noticeable. This keeps it from happening at
    // all for a kind the renderer can actually return.
    expect(silent).toEqual([]);
  });
});

describe("an unmapped ground kind fails instead of becoming sand", () => {
  it("throws rather than defaulting", () => {
    // The defect this replaces was `?? "sand"` at the call site: a ground kind
    // nobody had decided about sounded like sand, which is a lie a player cannot
    // see. A throw is a bug report.
    expect(() => surfaceForGround("quicksand")).toThrow(/no surface for ground kind "quicksand"/);
  });

  it("still answers for every kind the renderer declares", () => {
    for (const kind of GROUND_KINDS) {
      expect(() => surfaceForGround(kind)).not.toThrow();
    }
  });
});
