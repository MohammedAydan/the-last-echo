/**
 * The scale rule, run against the repository's own data.
 *
 * The generator and the broom used to be the reason these tests existed: both
 * were wrong in the repository and the rule had to say so. Both are fixed now,
 * so the tests assert the repository is clean AND prove the rule still fires on
 * a doctored declaration. A test that only reads the live data goes green when
 * the data is fixed and tells you nothing about the rule; a test that only
 * doctors data proves the rule and nothing about the repository. Both halves
 * are needed.
 */
import { describe, expect, it } from "vitest";
import { loadRepo, scaleRule, scaleTolerance, SCALE_TOLERANCE_METRES } from "../index.js";
import type { Repo } from "../types.js";

const repo = loadRepo();
const messages = (issues: readonly { message: string }[]): string => issues.map((issue) => issue.message).join("\n");

describe("scale", () => {
  it("measures the sandbags at the size their authoring files declare", () => {
    const errors = scaleRule.run(repo).filter((issue) => issue.severity === "error");
    expect(messages(errors)).not.toContain("prop.sandbag.filled_01");
    expect(messages(errors)).not.toContain("prop.sandbag.filled_02");
  });

  it("passes the generator, which now measures the set it was fitted to", () => {
    // 0.510 x 0.425 x 0.415 m against the Yamaha EF2600's 510 x 415 x 425 mm.
    const errors = scaleRule.run(repo).filter((issue) => issue.severity === "error");
    expect(messages(errors)).not.toContain("prop.generator.small");
  });

  it("passes the broom, which is the Poly Haven broom again", () => {
    // 0.490 x 1.454 x 0.113 m: the stool that used to sit at this id is gone.
    const errors = scaleRule.run(repo).filter((issue) => issue.severity === "error");
    expect(messages(errors)).not.toContain("prop.broom.wooden_01");
  });

  it("still fires on the generator when its declaration is wrong", () => {
    // The rule has to catch the generator if the declaration stops describing
    // the file, whichever direction the drift goes.
    const doctored: Repo = {
      ...repo,
      declarations: {
        ...repo.declarations,
        "prop.generator.small": { meters: [0.51, 0.425, 0.29], source: "Yamaha EF2600 owner's manual" },
      },
    };
    const issues = scaleRule.run(doctored);
    const generator = issues.find((issue) => issue.path.includes("prop.generator.small"));
    expect(generator?.severity).toBe("error");
    expect(generator?.message).toMatch(/prop\.generator\.small measures/);
  });

  it("asks for a real size on every prop a level actually places", () => {
    const warnings = scaleRule.run(repo).filter((issue) => issue.severity === "warning");
    expect(warnings.length).toBeGreaterThan(0);
    expect(messages(warnings)).toMatch(/is placed in a level but declares no real-world size/);
  });

  it("fails a declaration that does not match the file, in real data", () => {
    const doctored: Repo = {
      ...repo,
      declarations: {
        ...repo.declarations,
        // A sandbag inflated from 30 cm to 45 cm deep: the shape of the real bug.
        "prop.sandbag.filled_01": { meters: [0.5, 0.15, 0.45], source: "test" },
      },
    };
    const issues = scaleRule.run(doctored);
    const sandbag = issues.find((issue) => issue.path.includes("prop.sandbag.filled_01"));
    expect(sandbag?.severity).toBe("error");
    expect(sandbag?.message).toMatch(/z 0\.300 m against 0\.450 m/);
  });

  it("refuses a declaration with no source for the number", () => {
    const doctored: Repo = {
      ...repo,
      declarations: { ...repo.declarations, "prop.sandbag.filled_01": { meters: [0.5, 0.15, 0.3], source: " " } },
    };
    const issues = scaleRule.run(doctored);
    expect(issues.some((issue) => issue.message.includes("without saying where the number came from"))).toBe(true);
  });

  it("sets the tolerance from the export's own rounding, not from taste", () => {
    expect(scaleTolerance(0.5)).toBeCloseTo(0.01, 6);
    expect(scaleTolerance(0.1)).toBe(SCALE_TOLERANCE_METRES);
    // The failures the rule was built on are 1.6x to 2.6x, an order of magnitude out.
    expect(scaleTolerance(0.5) / 0.5).toBeLessThan(0.03);
  });
});
