import { describe, expect, it } from "vitest";
import { CLOTH_SWATCH_METRES, CLOTH_UV_SCALE, clothUvScalesFor } from "./cloth-scale.js";

describe("the cloth UV scale table", () => {
  it("is reachable row by row", () => {
    // The defect this test exists for: the lookup used to be `find` on the asset
    // followed by a prefix match on the material, so every asset got exactly one
    // row and the bell's lining row - the second row for the same asset - could
    // never be returned. A table whose second row is unreachable is a table with
    // one row and a comment. This asserts reachability, not the numbers.
    for (const entry of CLOTH_UV_SCALE) {
      const scales = clothUvScalesFor(entry.asset, entry.material);
      expect(scales, `${entry.asset} / ${entry.material} is not reached by the lookup`).toContain(
        entry.metresPerTile / CLOTH_SWATCH_METRES
      );
    }
  });

  it("serves the bell's lining and its canvas separately", () => {
    // Both rows belong to one asset, which is what a `find` could not express.
    // The numbers are read from the table rather than restated: this test is
    // about which row a material reaches, and a copy of the value here would
    // have to be edited every time the asset is re-measured - which is how a
    // test starts pinning yesterday's mesh.
    const row = (material: string): number =>
      CLOTH_UV_SCALE.find((entry) => entry.asset === "prop.tent.bell" && entry.material === material)?.metresPerTile ??
      Number.NaN;
    expect(clothUvScalesFor("prop.tent.bell", "mat.fabric.canvas_01")).toEqual([row("mat.fabric.canvas_01") / CLOTH_SWATCH_METRES]);
    expect(clothUvScalesFor("prop.tent.bell", "mat.fabric.canvas_lining")).toEqual([row("mat.fabric.canvas_lining") / CLOTH_SWATCH_METRES]);
    expect(row("mat.fabric.canvas_01")).not.toBe(row("mat.fabric.canvas_lining"));
  });

  it("serves both tents, so a fix for one is a fix for the other", () => {
    for (const asset of ["prop.tent.bell", "prop.tent.safari"]) {
      for (const material of ["mat.fabric.canvas_01", "mat.fabric.canvas_lining"]) {
        expect(clothUvScalesFor(asset, material), `${asset} / ${material} has no scale`).toHaveLength(1);
      }
    }
  });

  it("never matches one material with two rows", () => {
    // The load path multiplies every returned scale onto the tiling, so two rows
    // for one material would compound. The prefixes are disjoint today; this
    // fails the day a row is added that shadows another.
    for (const asset of ["prop.tent.bell", "prop.tent.safari"]) {
      for (const material of ["mat.fabric.canvas_01", "mat.fabric.canvas_lining", "mat.rope.hemp", "mat.wood.pole"]) {
        expect(clothUvScalesFor(asset, material).length, `${asset} / ${material} matches more than one row`).toBeLessThanOrEqual(1);
      }
    }
  });

  it("leaves a material it does not name alone", () => {
    expect(clothUvScalesFor("prop.tent.bell", "mat.rope.hemp")).toEqual([]);
    expect(clothUvScalesFor("prop.tent.bell", "mat.wood.pole")).toEqual([]);
    expect(clothUvScalesFor("prop.sandbag.flat", "mat.fabric.canvas_01")).toEqual([]);
  });

  it("still matches a variant the loader has suffixed", () => {
    expect(clothUvScalesFor("prop.tent.bell", "mat.fabric.canvas_01.lod1")).toEqual(
      clothUvScalesFor("prop.tent.bell", "mat.fabric.canvas_01")
    );
  });
});
