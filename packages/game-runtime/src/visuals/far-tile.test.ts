/**
 * Where the far ground's tile stops being information.
 *
 * The claim under test is arithmetic, not taste: at some distance one pixel row
 * covers more ground than the tile is wide, and past that point the tile cannot
 * put anything on the screen except an alias of itself. The fade has to end
 * there, not at a round number that happens to look far away.
 */
import { describe, expect, it } from "vitest";
import { FAR_TILE_FADE_END_M, FAR_TILE_FADE_START_M, FAR_TILE_METRES, farTileWeight, groundPerPixelRow } from "./far-tile.js";

describe("the pixel footprint the fade is derived from", () => {
  it("matches the measured frame at the distances it was measured at", () => {
    // Measured on 06-camp-wide: 810 rows, 68 degree vertical fov, 1.7 m eye.
    // 38 m at row 375 and 55.5 m at the plateau edge, and one row at 200 m is
    // 34.5 m of ground.
    expect(groundPerPixelRow(200)).toBeCloseTo(34.5, 0);
    expect(groundPerPixelRow(300)).toBeCloseTo(77.6, 0);
    expect(groundPerPixelRow(400)).toBeCloseTo(137.9, 0);
  });

  it("is sub-tile where the tile still has detail to give", () => {
    // At 40 m one row is 1.4 m: the tile is eight pixels wide and worth sampling.
    expect(groundPerPixelRow(40)).toBeLessThan(FAR_TILE_METRES / 4);
  });
});

describe("the fade ends where the tile is one pixel wide", () => {
  it("puts the end of the fade at one pixel per tile", () => {
    // This is the check that can fail: if the fade's end ever moves off the
    // distance where a pixel row covers a whole tile, the tile is either cut
    // while it still shows or kept while it aliases.
    const ratio = groundPerPixelRow(FAR_TILE_FADE_END_M) / FAR_TILE_METRES;
    expect(ratio).toBeGreaterThan(0.9);
    expect(ratio).toBeLessThan(1.1);
  });

  it("starts the fade while the tile is still more than half a pixel", () => {
    const ratio = groundPerPixelRow(FAR_TILE_FADE_START_M) / FAR_TILE_METRES;
    expect(ratio).toBeGreaterThan(0.4);
    expect(ratio).toBeLessThan(0.8);
  });
});

describe("the weight", () => {
  it("is full inside the near band and gone past the far band", () => {
    expect(farTileWeight(0)).toBe(1);
    expect(farTileWeight(FAR_TILE_FADE_START_M)).toBe(1);
    expect(farTileWeight(FAR_TILE_FADE_END_M)).toBe(0);
    expect(farTileWeight(2400)).toBe(0);
  });

  it("halves in the middle and never goes back up", () => {
    const mid = (FAR_TILE_FADE_START_M + FAR_TILE_FADE_END_M) / 2;
    expect(farTileWeight(mid)).toBeCloseTo(0.5, 6);
    let previous = 1;
    for (let d = FAR_TILE_FADE_START_M; d <= FAR_TILE_FADE_END_M; d += 1) {
      const w = farTileWeight(d);
      expect(w).toBeLessThanOrEqual(previous + 1e-12);
      previous = w;
    }
  });
});
