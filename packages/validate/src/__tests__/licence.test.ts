/**
 * The licence rule against the real licence CSV.
 *
 * The repository is public, so an asset with no licence record is an asset
 * nobody has cleared for publication. That is the state of 37 registry entries
 * today, and this rule is the reason it stops being invisible.
 */
import { describe, expect, it } from "vitest";
import { licenceRule, loadRepo } from "../index.js";
import type { LicenceRow, Repo } from "../types.js";

const repo = loadRepo();
const errors = licenceRule.run(repo).filter((issue) => issue.severity === "error");

describe("licence", () => {
  it("reports the registry entries whose licence record the CSV does not contain", () => {
    const missing = errors.filter((issue) => issue.message.includes("the licence CSV does not contain"));
    expect(missing.length).toBeGreaterThanOrEqual(30);
    expect(missing.length).toBeLessThan(60);
    expect(missing.map((issue) => issue.message).join("\n")).toMatch(/audio\.ambience|prop\.pipeline\.probe/);
  });

  it("reports the CSV's own template row as an unreferenced row", () => {
    const warnings = licenceRule.run(repo).filter((issue) => issue.severity === "warning");
    expect(warnings.some((issue) => issue.message.includes("is not referenced by the registry"))).toBe(true);
  });

  it("fails an asset whose record is not approved", () => {
    const target = repo.registry.find((asset) => asset.licenseRecordId.length > 0)!;
    const rows: LicenceRow[] = repo.licenceRows.map((row) =>
      row.asset_id === target.licenseRecordId ? { ...row, status: "pending" } : row,
    );
    const doctored: Repo = { ...repo, licenceRows: rows };
    const issues = licenceRule.run(doctored);
    expect(issues.some((issue) => issue.message.includes(`whose status is "pending"`))).toBe(true);
  });

  it("fails an attribution licence that carries no attribution text", () => {
    const attributed = repo.licenceRows.find((row) => /^CC[- ]BY/i.test(row.license_name ?? ""));
    expect(attributed).toBeDefined();
    const rows: LicenceRow[] = repo.licenceRows.map((row) =>
      row.asset_id === attributed!.asset_id ? { ...row, attribution_text: "" } : row,
    );
    const issues = licenceRule.run({ ...repo, licenceRows: rows });
    expect(issues.some((issue) => issue.message.includes("with no attribution text"))).toBe(true);
  });
});
