/**
 * Guard for the one engine constant this project has to spell out itself.
 *
 * The runtime hands the camera frame linear light by setting the camera's
 * tonemapping to TONEMAP_NONE. PlayCanvas 2.25.0 declares it in the engine's
 * constants with the value 6 but does not re-export it from the package entry
 * point, so scene.ts carries the number. This test reads the engine's own type
 * declarations instead of importing the engine, which needs a browser.
 *
 * When the engine starts exporting it from the entry point, this test goes red
 * on purpose: import the constant in scene.ts and delete TONEMAP_NONE_VALUE.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// playcanvas is a dependency of the renderer package, so resolve it from there.
const fromRenderer = createRequire(resolve(import.meta.dirname, "../../packages/game-runtime/src/scene.ts"));
const packageRoot = resolve(dirname(fromRenderer.resolve("playcanvas")), "playcanvas", "src");

describe("the inline TONEMAP_NONE value", () => {
  it("is still needed, because the engine does not export it from the entry point", () => {
    const index = readFileSync(join(packageRoot, "index.d.ts"), "utf8");
    expect(index).not.toMatch(/TONEMAP_NONE/);
  });

  it("is still 6 in the pinned build", () => {
    const constants = readFileSync(join(packageRoot, "scene", "constants.d.ts"), "utf8");
    expect(constants).toMatch(/TONEMAP_NONE:\s*6;/);
    expect(constants).toMatch(/TONEMAP_ACES:\s*3;/);
  });
});
