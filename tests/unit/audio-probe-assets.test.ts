import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PROBED_ASSET_IDS } from "../../tools/capture/src/audio-probe-assets.js";

/**
 * The capture audio check needs a browser and five minutes, so nobody runs it
 * to ask a question. That is how two of its probes came to name assets the
 * runtime does not have: `audio.footstep.sand_v1` has no file in the repository
 * and `audio.ambience.wind_open_v1` was retired from the ambience pool, and
 * both were reported as "rendered silence" for two nights.
 *
 * This test asks the same question in about a second, without a browser.
 */

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const REGISTRY_PATH = resolve(REPO_ROOT, "assets/manifests/asset-registry.json");

interface RegistryEntry {
  readonly assetId: string;
  readonly status: string;
  readonly runtimePath?: string;
}

const registry = JSON.parse(readFileSync(REGISTRY_PATH, "utf8")) as { assets: readonly RegistryEntry[] };

describe("the capture audio check measures assets the runtime has", () => {
  it("covers a broad spread of the soundscape", () => {
    expect(PROBED_ASSET_IDS.length).toBeGreaterThanOrEqual(20);
  });

  it("names only ids the runtime registry knows", () => {
    const known = new Set(registry.assets.map((entry) => entry.assetId));
    const fiction = PROBED_ASSET_IDS.filter((id) => !known.has(id));
    expect(fiction, `probed ids the runtime cannot resolve: ${fiction.join(", ")}`).toEqual([]);
  });

  it("points every probed id at a file that exists", () => {
    const byId = new Map(registry.assets.map((entry) => [entry.assetId, entry]));
    const broken = PROBED_ASSET_IDS.flatMap((id) => {
      const entry = byId.get(id);
      if (entry === undefined) return [];
      if (entry.runtimePath === undefined) return [`${id} has no runtimePath`];
      return existsSync(resolve(REPO_ROOT, entry.runtimePath)) ? [] : [`${id} points at a missing file: ${entry.runtimePath}`];
    });
    expect(broken).toEqual([]);
  });
});
