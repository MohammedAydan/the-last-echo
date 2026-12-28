import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import validator from "gltf-validator";
import { AssetResolver } from "@echo/level-loader";
import type { AssetId } from "@echo/shared-contracts";
import { REPO_ROOT, loadRegistry } from "../helpers/repo.js";

const PROBE = resolve(REPO_ROOT, "assets/runtime/test/prop_pipeline_probe.glb");

describe("pipeline probe asset", () => {
  it("exists and is a glTF 2.0 binary container", () => {
    expect(existsSync(PROBE)).toBe(true);
    const header = readFileSync(PROBE).subarray(0, 12);
    expect(header.readUInt32LE(0)).toBe(0x46546c67);
    expect(header.readUInt32LE(4)).toBe(2);
    expect(header.readUInt32LE(8)).toBe(readFileSync(PROBE).length);
  });

  it("passes the Khronos glTF Validator with no errors", async () => {
    const report = await validator.validateBytes(new Uint8Array(readFileSync(PROBE)), {
      uri: "assets/runtime/test/prop_pipeline_probe.glb",
    });
    expect(report.issues.messages.filter((message) => message.severity === 0)).toEqual([]);
    expect(report.issues.numErrors).toBe(0);
    expect(report.info?.totalTriangleCount).toBe(12);
  });

  it("is registered as ready and resolvable", () => {
    const resolver = new AssetResolver(loadRegistry());
    const resolved = resolver.resolve("prop.pipeline.probe" as AssetId, { requireReady: true });
    expect(resolved.ok).toBe(true);
  });
});
