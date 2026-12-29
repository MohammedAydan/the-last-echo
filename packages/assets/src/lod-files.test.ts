import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { AssetRegistry } from "@echo/shared-contracts";
import registryData from "../../../assets/manifests/asset-registry.json" with { type: "json" };

const ROOT = resolve(import.meta.dirname, "../../..");
const registry = registryData as unknown as AssetRegistry;

/**
 * A tier the registry claims and the disk does not hold is a 404 waiting for the
 * first player who walks far enough away, and a tier on disk that no row claims
 * is a file nobody loads. Both are silent, so both are asserted: deleting the
 * sandbag tiers without deleting their rows passes every other check here.
 */
describe("registry files", () => {
  it("holds every runtime path it claims", () => {
    const missing = registry.assets
      .filter((entry) => !existsSync(resolve(ROOT, entry.runtimePath)))
      .map((entry) => `${entry.assetId}: ${entry.runtimePath}`);
    expect(missing).toEqual([]);
  });

  it("holds every LOD tier it claims", () => {
    const missing = registry.assets.flatMap((entry) =>
      (entry.lods ?? [])
        .filter((tier) => !existsSync(resolve(ROOT, tier.runtimePath)))
        .map((tier) => `${entry.assetId} L${tier.level}: ${tier.runtimePath}`),
    );
    expect(missing).toEqual([]);
  });

  it("claims no tier for an asset too small to have one", () => {
    const below = registry.assets
      .filter((entry) => (entry.lods ?? []).length > 0 && (entry.triangles ?? 0) < 1500)
      .map((entry) => `${entry.assetId}: ${entry.triangles} triangles with ${entry.lods?.length} tiers`);
    expect(below).toEqual([]);
  });
});
