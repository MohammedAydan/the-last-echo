import { describe, expect, it } from "vitest";
import { auditCoverage, COVERAGE_LIMITS, MATERIALS, materialById, sharesOf } from "./index.js";

describe("the shoring budget", () => {
  const face = (timberHeight: number): { face: string; area: number; patches: { materialId: string; area: number }[] } => ({
    face: "trench wall",
    area: 9 * 2.4,
    patches: [{ materialId: "timber", area: 9 * timberHeight }],
  });

  it("is 40 per cent, and says where the number came from", () => {
    const timber = materialById("timber");
    expect(timber.coverage.maxShare).toBe(0.4);
    expect(timber.coverage.basis).toMatch(/92%/);
    expect(timber.coverage.basis).toMatch(/37%/);
  });

  it("fails the frame that started it: 2.2 m of boards on a 2.4 m cut", () => {
    const report = auditCoverage([face(2.2)]);
    expect(report.violations).toHaveLength(1);
    expect(report.violations[0]?.materialId).toBe("timber");
    expect(report.violations[0]?.share).toBeCloseTo(0.9167, 3);
    expect(report.violations[0]?.message).toMatch(/covers 92% of trench wall against a budget of 40%/);
  });

  it("passes the fix: 0.9 m of boards on the same cut", () => {
    expect(auditCoverage([face(0.9)]).violations).toEqual([]);
  });

  it("passes the pit wall at 0.8 m of a 2.8 m cut", () => {
    const report = auditCoverage([{ face: "pit wall", area: 9 * 2.8, patches: [{ materialId: "timber", area: 9 * 0.8 }] }]);
    expect(report.violations).toEqual([]);
  });
});

describe("faces made of ground and stone", () => {
  it("let their own material take the whole face", () => {
    const report = auditCoverage([{ face: "pit wall", area: 9 * 2.8, patches: [{ materialId: "limestone", area: 9 * 2.8 }] }]);
    expect(report.violations).toEqual([]);
  });
});

describe("unbudgeted families", () => {
  it("are reported, not passed silently", () => {
    const report = auditCoverage([{ face: "tent", area: 3 * 2.6, patches: [{ materialId: "canvas", area: 3 * 2.6 }] }]);
    expect(report.violations).toEqual([]);
    expect(report.unbudgeted.map((entry) => entry.materialId)).toContain("canvas");
  });
});

describe("measuring a face", () => {
  it("adds up repeated patches of the same material", () => {
    const shares = sharesOf({
      face: "pit wall",
      area: 10,
      patches: [
        { materialId: "timber", area: 2 },
        { materialId: "timber", area: 2 },
        { materialId: "limestone", area: 6 },
      ],
    });
    expect(shares).toEqual([
      { materialId: "timber", share: 0.4 },
      { materialId: "limestone", share: 0.6 },
    ]);
  });

  it("refuses a face with no area", () => {
    expect(() => sharesOf({ face: "nothing", area: 0, patches: [] })).toThrow(/no area/);
  });

  it("refuses a material nobody registered", () => {
    expect(() => auditCoverage([{ face: "wall", area: 1, patches: [{ materialId: "unobtainium", area: 1 }] }])).toThrow(/no material descriptor/);
  });
});

describe("the library as a whole", () => {
  it("gives every material a family with a stated coverage position", () => {
    for (const material of MATERIALS) {
      expect(material.coverage.basis.trim()).not.toBe("");
    }
  });

  it("reports a limit for the families that have one", () => {
    const byFamily = new Map(COVERAGE_LIMITS.map((entry) => [entry.family, entry.maxShare]));
    expect(byFamily.get("timber")).toBe(0.4);
    expect(byFamily.get("stone")).toBe(1);
    expect(byFamily.get("ground")).toBe(1);
    expect(byFamily.get("textile")).toBeNull();
  });
});
