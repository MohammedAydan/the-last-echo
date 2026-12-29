import { describe, expect, it } from "vitest";
import { tintedColours } from "../../packages/game-runtime/src/visuals/tint.js";

describe("the scatter's vertex colours", () => {
  it("writes alpha 1 instead of copying a packed occlusion channel", () => {
    // 0.008 is the alpha `env/rock_boulder_01.glb` carries in its vertex colours,
    // and 0.012 is `env/veg_single_root.glb`. Neither is opacity: they are
    // occlusion or wear packed into the channel by an export default.
    const source = new Float32Array([0.42, 0.38, 0.31, 0.008, 0.55, 0.5, 0.4, 0.012]);
    const out = tintedColours(source, 2);
    expect(out[3]).toBe(1);
    expect(out[7]).toBe(1);
    expect(out[0]).toBeCloseTo(0.42, 5);
    expect(out[6]).toBeCloseTo(0.4, 5);
  });

  it("gives every vertex four components, whatever the source had", () => {
    const out = tintedColours(new Float32Array(12), 3);
    expect(out).toHaveLength(12);
    expect(out[3]).toBe(1);
    expect(out[7]).toBe(1);
    expect(out[11]).toBe(1);
  });
});
