import { describe, expect, it } from "vitest";
import type { AssetId, AssetRegistry, AssetRegistryEntry } from "@echo/shared-contracts";
import { AssetResolver } from "./asset-resolver.js";

const entry = (over: Partial<AssetRegistryEntry> & { assetId: AssetId }): AssetRegistryEntry => ({
  kind: "prop",
  status: "ready",
  runtimePath: `assets/runtime/props/${String(over.assetId).replaceAll(".", "_")}.glb`,
  licenseRecordId: "project-original",
  ...over,
}) as AssetRegistryEntry;

const registry = (assets: readonly AssetRegistryEntry[]): AssetRegistry => ({ schemaVersion: 1, assets });

describe("AssetResolver tiers", () => {
  it("resolves the tiers a tiered asset ships", () => {
    const resolver = new AssetResolver(registry([
      entry({
        assetId: "prop.sandbag.filled_01" as AssetId,
        triangles: 350,
        lods: [
          { level: 1, runtimePath: "assets/runtime/lod/sandbag_01_l1.glb", triangles: 175, switchDistanceM: 3.2 },
          { level: 2, runtimePath: "assets/runtime/lod/sandbag_01_l2.glb", triangles: 70, switchDistanceM: 5.1 },
        ],
      }),
    ]));
    const resolved = resolver.resolve("prop.sandbag.filled_01" as AssetId);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok || resolved.value.source !== "file") throw new Error("expected a file asset");
    expect(resolved.value.lods).toEqual([
      { level: 1, url: "./assets/runtime/lod/sandbag_01_l1.glb", triangles: 175, switchDistanceM: 3.2 },
      { level: 2, url: "./assets/runtime/lod/sandbag_01_l2.glb", triangles: 70, switchDistanceM: 5.1 },
    ]);
  });

  it("drops a tier with a bad path and keeps the asset", () => {
    const resolver = new AssetResolver(registry([
      entry({
        assetId: "prop.barrel.wooden_01" as AssetId,
        lods: [
          { level: 1, runtimePath: "../outside/l1.glb", triangles: 100 },
          { level: 2, runtimePath: "assets/runtime/lod/barrel_l2.glb", triangles: 40 },
        ],
      }),
    ]));
    const resolved = resolver.resolve("prop.barrel.wooden_01" as AssetId);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok || resolved.value.source !== "file") throw new Error("expected a file asset");
    expect(resolved.value.lods?.map((tier) => tier.level)).toEqual([2]);
  });

  it("omits lods entirely for an asset with none", () => {
    const resolver = new AssetResolver(registry([entry({ assetId: "prop.crate.military_01" as AssetId })]));
    const resolved = resolver.resolve("prop.crate.military_01" as AssetId);
    if (!resolved.ok || resolved.value.source !== "file") throw new Error("expected a file asset");
    expect(resolved.value.lods).toBeUndefined();
  });
});
