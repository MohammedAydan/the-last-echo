import { describe, expect, it } from "vitest";
import { checkDimensions, dimensionTable, type DimensionTable } from "./dimensions.js";

describe("checkDimensions", () => {
  it("accepts the sandbag against USACE", () => {
    const report = checkDimensions();
    expect(report.problems.filter((problem) => problem.assetId.startsWith("prop.sandbag"))).toEqual([]);
  });

  it("flags a prop 40% off its documented size", () => {
    const planted: DimensionTable = {
      schemaVersion: 1,
      tolerance: 0.15,
      rows: [
        {
          assetId: "prop.crate.planted",
          depicts: "crate",
          measured: [1.7, 0.762, 0.762],
          real: [1.219, 0.762, 0.762],
          source: { name: "ULINE", url: "https://example.invalid" },
        },
      ],
    };
    const report = checkDimensions(planted);
    expect(report.problems).toHaveLength(1);
    expect(report.problems[0]?.axis).toBe(0);
  });

  it("keeps an unsourced row out of the check instead of inventing a number", () => {
    expect(checkDimensions().unsourced).toContain("env.boulder.desert");
  });

  it("carries a source url for every row it checks", () => {
    for (const row of dimensionTable.rows) {
      if (row.real === null) expect(row.source).toBeNull();
      else expect(row.source?.url).toMatch(/^https?:\/\//);
    }
  });
});
