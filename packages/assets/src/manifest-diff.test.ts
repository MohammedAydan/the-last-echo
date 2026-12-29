import { describe, expect, it } from "vitest";
import type { AssetRegistry } from "@echo/shared-contracts";
import { diffRegistries, formatDiff } from "./manifest-diff.js";

const entry = (assetId: string, overrides: Record<string, unknown> = {}) => ({
  assetId,
  kind: "prop",
  status: "ready",
  runtimePath: `assets/runtime/props/${assetId}.glb`,
  licenseRecordId: "PH_TEST",
  triangles: 100,
  ...overrides,
});

const registry = (assets: readonly unknown[]): AssetRegistry => ({ schemaVersion: 1, assets }) as unknown as AssetRegistry;

describe("diffRegistries", () => {
  it("reports added and removed ids", () => {
    const diff = diffRegistries(registry([entry("a"), entry("b")]), registry([entry("b"), entry("c")]));
    expect(diff.added).toEqual(["c"]);
    expect(diff.removed).toEqual(["a"]);
    expect(diff.changed).toEqual([]);
  });

  it("reports a changed licence record", () => {
    const diff = diffRegistries(registry([entry("a")]), registry([entry("a", { licenseRecordId: "PH_OTHER" })]));
    expect(diff.changed).toHaveLength(1);
    expect(diff.changed[0]?.changes[0]?.field).toBe("licenseRecordId");
  });

  it("reports a dropped LOD tier", () => {
    const before = registry([entry("a", { lods: [{ level: 1, runtimePath: "l1.glb", triangles: 50 }] })]);
    const after = registry([entry("a", { lods: [] })]);
    const diff = diffRegistries(before, after);
    expect(diff.changed[0]?.changes.map((change) => change.field)).toContain("lods");
    expect(formatDiff(diff)[0]).toContain("lods");
  });

  it("says nothing when nothing changed", () => {
    expect(diffRegistries(registry([entry("a")]), registry([entry("a")]))).toEqual({ added: [], removed: [], changed: [] });
  });
});
