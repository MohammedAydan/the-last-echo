/**
 * The scale rule, run against the repository's own data.
 *
 * Two of these tests are the reason the rule exists: the generator and the
 * broom are wrong in the repository today, and the rule has to say so. The
 * third proves it still fires when a declaration is doctored, so a green run
 * means the data is right rather than the rule asleep.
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

  it("catches the generator, which measures 1.6 times its documented set", () => {
    const errors = scaleRule.run(repo).filter((issue) => issue.severity === "error");
    const generator = errors.find((issue) => issue.path.includes("prop.generator.small"));
    expect(generator).toBeDefined();
    // 0.809 m tall against a documented 0.509 x 0.426 x 0.289 set.
    expect(generator?.message).toMatch(/prop\.generator\.small measures/);
    expect(generator?.message).toMatch(/1\.59x|1\.35x|1\.86x/);
  });

  it("catches the broom, whose runtime path measures a stool", () => {
    const errors = scaleRule.run(repo).filter((issue) => issue.severity === "error");
    const broom = errors.find((issue) => issue.path.includes("prop.broom.wooden_01"));
    expect(broom).toBeDefined();
    expect(broom?.message).toMatch(/y 0\.437 m against 1\.450 m/);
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
