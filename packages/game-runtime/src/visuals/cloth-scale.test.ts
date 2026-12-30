import { describe, expect, it } from "vitest";
import { CLOTH_UV_SCALE, CLOTH_SWATCH_METRES, clothRowsShadowed, clothScalesFor, type ClothScale } from "./cloth-scale.js";

describe("the cloth table", () => {
  it("reaches every row for the asset that has two", () => {
    // The bug this replaced: `find` returned the canvas row and the lining row was
    // dead, so the lining stayed 4.2 times too coarse while the canvas was fixed.
    const rows = clothScalesFor("prop.tent.bell");
    expect(rows.map((row) => row.material)).toEqual(["mat.fabric.canvas_01", "mat.fabric.canvas_lining"]);
  });

  it("has no row shadowed by a broader sibling", () => {
    // A numbers test would pass on every row in the table, because every number in
    // it is right. What can fail is reachability, and this is what that looks like
    // as an assertion.
    expect(clothRowsShadowed()).toEqual([]);
  });

  it("applies the tint only to the row that carries it", () => {
    const rows = clothScalesFor("prop.tent.bell");
    const tinted = rows.filter((row) => row.tint !== undefined);
    expect(tinted.map((row) => row.material)).toEqual(["mat.fabric.canvas_01"]);
  });

  it("carries a scale for every row, and a scale above one for coarser cloth", () => {
    for (const row of CLOTH_UV_SCALE) {
      expect(row.metresPerTile).toBeGreaterThan(0);
      expect(row.metresPerTile / CLOTH_SWATCH_METRES).toBeGreaterThan(1);
    }
  });

  it("matches a material by prefix, which is how the loader names variants", () => {
    const rows: readonly ClothScale[] = [{ asset: "a", material: "mat.fabric.canvas_01", metresPerTile: 0.5 }];
    const material = "mat.fabric.canvas_01.clone";
    const matched = clothScalesFor("a", rows).filter((row) => material.startsWith(row.material));
    expect(matched).toHaveLength(1);
  });

  it("finds a shadowed row when one is there", () => {
    const rows: readonly ClothScale[] = [
      { asset: "a", material: "mat.cloth", metresPerTile: 0.5 },
      { asset: "a", material: "mat.cloth.lining", metresPerTile: 1.0 },
    ];
    expect(clothRowsShadowed(rows)).toEqual(["a/mat.cloth.lining"]);
  });
});
