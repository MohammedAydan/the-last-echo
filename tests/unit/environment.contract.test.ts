import { describe, expect, it } from "vitest";
import { loadLevel, validateAgainstSchema } from "@echo/level-loader";
import { generatedAssetIds } from "@echo/masonry";
import { knownStoryTriggerIds } from "@echo/narrative";
import { createDefaultInteractions } from "@echo/gameplay";
import { isAssetId } from "@echo/shared-contracts";
import { clone, loadGizaLevel, loadRegistry, typedGizaLevel } from "../helpers/repo.js";

/**
 * The environment block names the level's sky. It is optional, and when it names
 * an asset that asset has to be a sky: the renderer builds image-based lighting
 * from it, so pointing it at a boulder would light the level with a rock.
 */
const context = () => ({
  registry: loadRegistry(),
  generatedAssets: generatedAssetIds() as never,
  knownStoryTriggers: knownStoryTriggerIds,
  knownInteractions: createDefaultInteractions().ids(),
});

const issuesFor = (mutate: (manifest: Record<string, unknown>) => void) => {
  const manifest = clone(loadGizaLevel()) as Record<string, unknown>;
  mutate(manifest);
  const result = loadLevel(manifest, context());
  return result.ok ? [] : result.error;
};

describe("level environment", () => {
  it("stays optional", () => {
    expect(issuesFor((manifest) => {
      delete manifest["environment"];
    })).toEqual([]);
  });

  it("accepts a null sky with a fallback", () => {
    expect(issuesFor((manifest) => {
      manifest["environment"] = { skyAsset: null, fallback: "procedural" };
    })).toEqual([]);
  });

  it("accepts a sky intensity", () => {
    expect(issuesFor((manifest) => {
      manifest["environment"] = { skyAsset: null, skyIntensity: 1.4 };
    })).toEqual([]);
  });

  it("rejects a sky id that is not in the registry", () => {
    const issues = issuesFor((manifest) => {
      manifest["environment"] = { skyAsset: "sky.dawn.desk_01" };
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ path: "environment.skyAsset", code: "asset.unknown" });
  });

  it("rejects a sky id that resolves to something that is not a sky", () => {
    const issues = issuesFor((manifest) => {
      manifest["environment"] = { skyAsset: "env.boulder.desert" };
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ path: "environment.skyAsset", code: "level.environment_not_sky" });
  });

  it("rejects an unknown fallback", () => {
    const issues = issuesFor((manifest) => {
      manifest["environment"] = { skyAsset: null, fallback: "starfield" };
    });
    expect(issues.some((problem) => problem.path.startsWith("environment.fallback"))).toBe(true);
  });

  it("rejects a field the contract does not know", () => {
    const issues = issuesFor((manifest) => {
      manifest["environment"] = { skyAsset: null, exposure: 2 };
    });
    expect(issues.some((problem) => problem.path === "environment.exposure")).toBe(true);
  });

  it("keeps the TypeScript interface in step with the JSON Schema", () => {
    const manifest = typedGizaLevel() as unknown as Record<string, unknown>;
    manifest["environment"] = { skyAsset: null, skyIntensity: 1, fallback: "flat" };
    expect(validateAgainstSchema("levelManifest", manifest)).toEqual([]);
  });

  it("accepts a sky asset id under the sky namespace", () => {
    expect(isAssetId("sky.dawn.desert_01")).toBe(true);
    expect(isAssetId("sky.dawn")).toBe(false);
  });

  it("accepts a sky entry and its .hdr runtime path end to end", () => {
    // The resolver enforces the extension whitelist in code as well as in the
    // schema, so a sky has to pass both.
    const registry = clone(loadRegistry()) as unknown as Record<string, unknown>;
    const assets = registry["assets"] as Record<string, unknown>[];
    assets.push({
      // A probe id: the test must not depend on which skies the registry ships.
      assetId: "sky.dawn.contract_probe",
      kind: "sky",
      status: "ready",
      runtimePath: "assets/runtime/env/sky/contract_probe.hdr",
      licenseRecordId: "PROBE",
      sourcePath: "assets/source/probe/contract_probe.hdr",
    });
    const manifest = clone(loadGizaLevel()) as Record<string, unknown>;
    manifest["environment"] = { skyAsset: "sky.dawn.contract_probe", skyIntensity: 1 };
    const result = loadLevel(manifest, {
      registry: registry as never,
      generatedAssets: generatedAssetIds() as never,
      knownStoryTriggers: knownStoryTriggerIds,
      knownInteractions: createDefaultInteractions().ids(),
    });
    expect(result.ok ? [] : result.error).toEqual([]);
  });

  it("accepts a sky entry in the asset registry itself", () => {
    // The registry has its own assetId pattern; a sky id has to pass that one
    // too, or the level can name a sky the registry cannot hold.
    const registry = clone(loadRegistry()) as unknown as Record<string, unknown>;
    const assets = registry["assets"] as Record<string, unknown>[];
    assets.push({
      assetId: "sky.dawn.desert_01",
      kind: "sky",
      status: "ready",
      runtimePath: "assets/runtime/sky/desert_dawn_2k.hdr",
      licenseRecordId: "SKY_DAWN_01",
      sourcePath: "assets/source/sky/desert_dawn_2k.hdr",
    });
    expect(validateAgainstSchema("assetRegistry", registry)).toEqual([]);
  });
});
