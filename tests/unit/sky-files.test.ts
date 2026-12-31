/**
 * Every sky the registry names has to be a sky the runtime can actually read.
 *
 * The level named `sky.sunrise.qwantani_sunrise_puresky`, and the frame showed a
 * sun in the wrong place with the ground lit from a different one: the engine's
 * Radiance reader had declined the file, the runtime had fallen back to drawing
 * the lighting file, and nothing anywhere said so. A file the runtime cannot
 * read is a broken asset, and it belongs in a test rather than in a frame three
 * hours later.
 *
 * The reader is the repository's own (`parseRadianceRgbe`), which is the one the
 * fallback path uses, so this asks the question the runtime asks and not a
 * second question with a second answer.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRadianceRgbe } from "../../packages/game-runtime/src/visuals/atmosphere.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

interface RegistryAsset {
  readonly assetId?: string;
  readonly kind?: string;
  readonly status?: string;
  readonly runtimePath?: string;
}

const skyFiles = (): { id: string; path: string }[] => {
  const registry = JSON.parse(readFileSync(resolve(REPO_ROOT, "assets/manifests/asset-registry.json"), "utf8")) as {
    assets?: RegistryAsset[];
  };
  return (registry.assets ?? [])
    .filter((asset) => asset.kind === "sky" && typeof asset.runtimePath === "string" && asset.runtimePath.endsWith(".hdr"))
    .map((asset) => ({ id: asset.assetId ?? asset.runtimePath ?? "", path: resolve(REPO_ROOT, asset.runtimePath ?? "") }));
};

describe("the sky files the registry names", () => {
  const files = skyFiles();

  it("are found at all, so this file cannot pass by looking at nothing", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(skyFiles())("$id reads as a Radiance image with light in it", ({ path }) => {
    const bytes = new Uint8Array(readFileSync(path));
    const parsed = parseRadianceRgbe(bytes);
    expect(parsed, `${path} does not parse as a Radiance image`).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.width).toBeGreaterThan(0);
    expect(parsed.height).toBeGreaterThan(0);
    expect(parsed.rgbe.length).toBe(parsed.width * parsed.height * 4);
    // A file that parses and carries no light draws a black sky, which is the
    // failure the 4x4 zero texture produced without an error.
    let peak = 0;
    for (let index = 0; index < parsed.rgbe.length; index += 4) {
      const exponent = parsed.rgbe[index + 3] as number;
      if (exponent === 0) continue;
      const scale = Math.pow(2, exponent - 128) / 255;
      const radiance = Math.max(
        (parsed.rgbe[index] as number) * scale,
        (parsed.rgbe[index + 1] as number) * scale,
        (parsed.rgbe[index + 2] as number) * scale,
      );
      if (radiance > peak) peak = radiance;
    }
    expect(peak, `${path} carries no light`).toBeGreaterThan(0);
  });
});
