import { describe, expect, it } from "vitest";
import { linearLuminance, MATERIALS, materialById, MIN_REFLECTANCE, problemsWith, TINTS } from "./index.js";

/**
 * The library's own audit.
 *
 * Every descriptor is checked against the rules in `problemsWith`. This suite
 * asserts the exact set of problems the library has today, so a new one fails
 * the build and a fixed one fails until it is removed from the list. A library
 * whose known faults are written down is a library that can be trusted about the
 * rest.
 */
interface KnownFault {
  readonly id: string;
  readonly match: RegExp;
  /** What the fault is. */
  readonly why: string;
  /** What is being done about it, named. */
  readonly fix: string;
}

/**
 * Faults that are understood and waiting on a named fix.
 *
 * The list is empty, and that is the point. Steel was on it for one commit — the
 * same "a metal's albedo is its reflectance" fault as the compass — and it was
 * fixed rather than parked. An entry here is a promise with a fix attached; the
 * test below fails on the count, so adding one instead of fixing it does not
 * pass.
 */
const known: readonly KnownFault[] = [];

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

  it("has no faults at all: the known-fault list is empty", () => {
    const found = MATERIALS.flatMap((material) =>
      problemsWith(material).map((problem) => ({ id: material.id, problem })),
    );
    expect(known).toHaveLength(0);
    expect(found).toEqual([]);
  });

  it("keeps every known fault a promise with a reason and a named fix", () => {
    for (const entry of known) {
      expect(entry.why.length).toBeGreaterThan(20);
      expect(entry.fix.length).toBeGreaterThan(10);
    }
  });

  it("gives its one metal a reflectance it could actually reflect with", () => {
    const metals = MATERIALS.filter((material) => material.metalness >= 0.5);
    expect(metals.map((material) => material.id)).toEqual(["steel"]);
    for (const metal of metals) {
      expect(metal.channels.albedo.role).toBe("reflectance");
      expect(linearLuminance(metal.channels.albedo.reference)).toBeGreaterThanOrEqual(MIN_REFLECTANCE);
    }
  });

  it("states where every surface gets its colour", () => {
    for (const material of MATERIALS) {
      expect(["map", "reference"]).toContain(material.albedoSource);
      if (material.surface === null) expect(material.albedoSource).toBe("reference");
      else expect(material.albedoSource).toBe("map");
    }
  });

  it("keeps the far dunes unlit and the lamps emissive", () => {
    expect(materialById("dune").lit).toBe(false);
    expect(materialById("lamp").emissive).not.toBeNull();
  });

  it("declares vertex colour only where the mesh carries it", () => {
    // Every entry here is a mesh that writes a colour buffer, checked against
    // `mesh.ts`: the pit floor, and the tent cloth, whose five wear terms are per
    // vertex. A descriptor added here without a mesh behind it makes the source
    // of truth false.
    const tinted = MATERIALS.filter((material) => material.vertexColour === "rgb").map((material) => material.id);
    // Sorted, because the assertion is about which materials declare a channel
    // and not about the order they appear in the library. The unsorted form
    // passed until the library gained a material ahead of these two and then
    // failed on the ordering rather than on the fact.
    expect(tinted.sort()).toEqual(["canvasCloth", "floorDirt"]);
  });

  it("keeps the reference colours the surfaces are generated from", () => {
    expect(materialById("limestone").channels.albedo.reference).toEqual(TINTS.stone);
    expect(materialById("timber").channels.albedo.reference).toEqual(TINTS.timber);
  });
});
