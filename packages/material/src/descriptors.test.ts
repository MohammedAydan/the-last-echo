import { describe, expect, it } from "vitest";
import { MATERIALS, materialById, problemsWith, TINTS } from "./index.js";

/**
 * The library's own audit.
 *
 * Every descriptor is checked against the rules in `problemsWith`. This suite
 * asserts the exact set of problems the library has today, so a new one fails
 * the build and a fixed one fails until it is removed from the list. A library
 * whose known faults are written down is a library that can be trusted about the
 * rest.
 */
const known: readonly { readonly id: string; readonly match: RegExp; readonly why: string }[] = [
  {
    id: "steel",
    match: /reflectance 0\.0\d+ linear is under the 0\.35 floor/,
    why:
      "the steel tint is (78, 82, 86) at metalness 0.72, which is 0.08 linear: the same fault as the compass, " +
      "and the same fix — a real steel reflectance, raised in the renderer's adapter in the follow-up commit",
  },
];

describe("the material library", () => {
  it("has an id for every entry and no duplicates", () => {
    const ids = MATERIALS.map((material) => material.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("limestone");
    expect(ids).toContain("timber");
  });

  it("states a coverage position for every material", () => {
    for (const material of MATERIALS) {
      expect(material.coverage.basis.length).toBeGreaterThan(10);
    }
  });

  it("reports exactly the problems it knows about, and no others", () => {
    const found = MATERIALS.flatMap((material) =>
      problemsWith(material).map((problem) => ({ id: material.id, problem })),
    );
    const unexpected = found.filter((entry) => !known.some((k) => k.id === entry.id && k.match.test(entry.problem)));
    expect(unexpected).toEqual([]);
    for (const entry of known) {
      expect(found.some((f) => f.id === entry.id && entry.match.test(f.problem)), `${entry.id} is no longer flagged`).toBe(true);
    }
  });

  it("has one metal, and it is the one with the known fault", () => {
    const metals = MATERIALS.filter((material) => material.metalness >= 0.5).map((material) => material.id);
    expect(metals).toEqual(["steel"]);
  });

  it("keeps the far dunes unlit and the lamps emissive", () => {
    expect(materialById("dune").lit).toBe(false);
    expect(materialById("lamp").emissive).not.toBeNull();
  });

  it("declares vertex colour only where the mesh carries it", () => {
    const tinted = MATERIALS.filter((material) => material.vertexColour === "rgb").map((material) => material.id);
    expect(tinted).toEqual(["floorDirt"]);
  });

  it("keeps the reference colours the surfaces are generated from", () => {
    expect(materialById("limestone").channels.albedo.reference).toEqual(TINTS.stone);
    expect(materialById("timber").channels.albedo.reference).toEqual(TINTS.timber);
  });
});
