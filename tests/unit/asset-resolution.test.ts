import { describe, expect, it } from "vitest";
import { AssetResolver, toRuntimeUrl } from "@echo/level-loader";
import type { AssetId, AssetRegistry } from "@echo/shared-contracts";
import { loadRegistry } from "../helpers/repo.js";

const registryWith = (runtimePath: string, status: "ready" | "pending" = "ready"): AssetRegistry => ({
  schemaVersion: 1,
  assets: [
    {
      assetId: "prop.generator.small" as AssetId,
      kind: "prop",
      status,
      runtimePath,
      licenseRecordId: "project-original",
      ...(status === "ready" ? { triangles: 12 } : {}),
    },
  ],
});

describe("asset id resolution", () => {
  it("resolves a registered asset to a fetchable url", () => {
    const resolver = new AssetResolver(loadRegistry());
    const resolved = resolver.resolve("prop.pipeline.probe" as AssetId);
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      // Relative to the document, not root-absolute: the game is published under
      // a subpath, and a leading slash sends every fetch to the domain root.
      expect(resolved.value.url).toBe("./assets/runtime/test/prop_pipeline_probe.glb");
      expect(resolved.value.status).toBe("ready");
    }
  });

  it("reports an unknown asset instead of inventing a path", () => {
    const resolver = new AssetResolver(loadRegistry());
    const resolved = resolver.resolve("prop.ghost.asset" as AssetId);
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) expect(resolved.error.code).toBe("asset.unknown");
  });

  it("refuses a pending asset for a release build", () => {
    // Every shipped asset is ready now, so the pending case is built here.
    const resolver = new AssetResolver(registryWith("assets/runtime/test/prop_pipeline_probe.glb", "pending"));
    const resolved = resolver.resolve("prop.generator.small" as AssetId, { requireReady: true });
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) expect(resolved.error.code).toBe("asset.not_ready");
  });

  it("reports duplicate registry entries", () => {
    const registry = registryWith("assets/runtime/test/prop_pipeline_probe.glb");
    const duplicated: AssetRegistry = { schemaVersion: 1, assets: [...registry.assets, ...registry.assets] };
    const resolver = new AssetResolver(duplicated);
    expect(resolver.duplicates).toEqual(["prop.generator.small"]);
  });

  it("rejects path traversal", () => {
    const result = toRuntimeUrl("assets/runtime/../../etc/passwd.glb");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("path.traversal");
  });

  it("rejects absolute paths", () => {
    const result = toRuntimeUrl("/assets/runtime/test/prop_pipeline_probe.glb");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("path.absolute");
  });

  it("rejects backslashes", () => {
    const result = toRuntimeUrl("assets\\runtime\\test\\probe.glb");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("path.separator");
  });

  it("rejects files outside assets/runtime", () => {
    const result = toRuntimeUrl("assets/source/raw/probe.glb");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("path.not_runtime");
  });

  it("rejects an unsupported extension", () => {
    const result = toRuntimeUrl("assets/runtime/test/probe.exe");
    expect(result.ok).toBe(false);
  });
});
