import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { colliderBounds, drawnBounds } from "../../tools/assets/src/build-prop-bounds.js";

const body = readFileSync(resolve(process.cwd(), "assets/runtime/char/adam_body.glb"));
const arms = readFileSync(resolve(process.cwd(), "assets/runtime/char/adam_arms.glb"));

/**
 * `bounds` builds a collider, so it has to mean the space the character takes up.
 * A character in bind pose stands with its arms out, and nothing in the game is
 * drawn that way; the box measured from that pose is 1.86 m across and does not fit
 * down a corridor.
 */
describe("character collider bounds", () => {
  it("measures the body, not the width of its T-pose", () => {
    const drawn = drawnBounds(body);
    expect(drawn?.size[0]).toBeCloseTo(1.8589, 3);

    const collider = colliderBounds(body);
    expect(collider?.size[0]).toBeCloseTo(0.424, 3);
    expect(collider?.size[1]).toBeCloseTo(1.8196, 3);
    expect(collider?.size[2]).toBeCloseTo(0.337, 3);
    // The difference is the arms: 1.44 m of span that no corridor has to fit.
    expect((drawn?.size[0] ?? 0) - (collider?.size[0] ?? 0)).toBeGreaterThan(1.4);
  });

  it("keeps the drawn box for a file that is all arms", () => {
    // adam_arms is a first-person viewmodel and is never placed, so it has nothing
    // to exclude and keeps its own box rather than measuring as empty.
    const collider = colliderBounds(arms);
    expect(collider?.size[0]).toBeCloseTo(1.8589, 3);
    expect(collider?.size[1]).toBeCloseTo(0.2282, 3);
  });

  it("agrees with what the registry recorded", () => {
    const registry = JSON.parse(
      readFileSync(resolve(process.cwd(), "assets/manifests/asset-registry.json"), "utf8"),
    ) as { assets: { assetId: string; bounds?: number[] }[] };
    const recorded = registry.assets.find((entry) => entry.assetId === "char.adam.body")?.bounds;
    expect(recorded?.[0]).toBeCloseTo(colliderBounds(body)?.size[0] ?? -1, 3);
    expect(recorded?.[1]).toBeCloseTo(colliderBounds(body)?.size[1] ?? -1, 3);
  });
});
