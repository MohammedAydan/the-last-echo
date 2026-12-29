import { describe, expect, it } from "vitest";
import {
  defineMaterial,
  linearLuminance,
  MaterialDescriptorError,
  MIN_REFLECTANCE,
  problemsWith,
  vertexColourRequirement,
  type MaterialDescriptor,
} from "./index.js";

const base: MaterialDescriptor = {
  id: "test.sand",
  family: "ground",
  surface: "sand",
  albedoSource: "map",
  tiling: 1,
  gloss: 0.1,
  metalness: 0,
  vertexColour: null,
  emissive: null,
  emissiveIntensity: 0,
  lit: true,
  opacity: 1,
  blended: false,
  channels: {
    albedo: { role: "pigment", reference: { r: 150, g: 140, b: 120 }, note: "test" },
    roughness: { min: 0.8, max: 0.9, source: "authored", note: "test" },
    normal: { strength: 1, note: "test" },
  },
  coverage: { maxShare: 1, basis: "test" },
};

const withChanges = (changes: Partial<MaterialDescriptor>): MaterialDescriptor => ({ ...base, ...changes });

describe("linear luminance", () => {
  it("reads a mid grey as the eye does", () => {
    expect(linearLuminance({ r: 0, g: 0, b: 0 })).toBe(0);
    expect(linearLuminance({ r: 255, g: 255, b: 255 })).toBeCloseTo(1, 5);
    // sRGB 128 is about 0.216 linear, not 0.5: the number that matters for a
    // reflectance is the linear one.
    expect(linearLuminance({ r: 128, g: 128, b: 128 })).toBeCloseTo(0.2159, 3);
  });
});

describe("a metal's albedo is its reflectance", () => {
  it("rejects a metal that calls its albedo a pigment", () => {
    const problems = problemsWith(withChanges({ metalness: 0.72 }));
    expect(problems.join(" ")).toMatch(/albedo is its reflectance/);
  });

  it("rejects a metal too dark to reflect anything", () => {
    // The compass, measured: base colour (70, 56, 42) over the metal, which is
    // 0.06 linear against brass at about 0.79.
    const problems = problemsWith(
      withChanges({
        id: "test.compass",
        family: "metal",
        metalness: 0.58,
        channels: {
          ...base.channels,
          albedo: { role: "reflectance", reference: { r: 70, g: 56, b: 42 }, note: "the compass scan" },
        },
      }),
    );
    expect(problems.join(" ")).toMatch(/reflectance 0\.0\d+ linear is under/);
  });

  it("accepts a metal with a real reflectance", () => {
    const problems = problemsWith(
      withChanges({
        family: "metal",
        metalness: 0.72,
        channels: {
          ...base.channels,
          albedo: { role: "reflectance", reference: { r: 180, g: 184, b: 188 }, note: "steel" },
        },
      }),
    );
    expect(problems).toEqual([]);
    expect(linearLuminance({ r: 180, g: 184, b: 188 })).toBeGreaterThan(MIN_REFLECTANCE);
  });

  it("rejects a dielectric that claims to be a reflectance", () => {
    const problems = problemsWith(
      withChanges({ channels: { ...base.channels, albedo: { role: "reflectance", reference: { r: 180, g: 184, b: 188 }, note: "x" } } }),
    );
    expect(problems.join(" ")).toMatch(/not metal/);
  });
});

describe("coverage numbers have to say where they came from", () => {
  it("rejects a budget with no basis", () => {
    expect(problemsWith(withChanges({ coverage: { maxShare: 0.4, basis: "  " } })).join(" ")).toMatch(/needs a basis/);
  });

  it("rejects an unbudgeted material with no reason", () => {
    expect(problemsWith(withChanges({ coverage: { maxShare: null, basis: "" } })).join(" ")).toMatch(/why/);
  });

  it("rejects a share outside 0 to 1", () => {
    expect(problemsWith(withChanges({ coverage: { maxShare: 1.4, basis: "x" } })).join(" ")).toMatch(/between 0 and 1/);
  });
});

describe("a surface with no colour is an error, not a white mesh", () => {
  it("rejects a material with no surface and no albedo reference", () => {
    const problems = problemsWith(withChanges({ surface: null, albedoSource: "map" }));
    expect(problems.join(" ")).toMatch(/no surface and no albedo reference|no surface: nothing will be drawn/);
  });

  it("rejects a pure white reference used as a placeholder", () => {
    const problems = problemsWith(
      withChanges({
        surface: null,
        albedoSource: "reference",
        channels: { ...base.channels, albedo: { role: "pigment", reference: { r: 255, g: 255, b: 255 }, note: "x" } },
      }),
    );
    expect(problems.join(" ")).toMatch(/pure white: that is a placeholder/);
  });

  it("rejects a map on a material that has no surface to map", () => {
    expect(problemsWith(withChanges({ surface: null, albedoSource: "map" })).join(" ")).toMatch(/no surface/);
  });
});

describe("vertex colour", () => {
  it("passes the requirement through for the adapter to honour", () => {
    expect(vertexColourRequirement(withChanges({ vertexColour: "rgb" }))).toBe("rgb");
    expect(vertexColourRequirement(base)).toBeNull();
  });

  it("accepts vertex colour on a material with no map: it tints the diffuse", () => {
    expect(problemsWith(withChanges({ vertexColour: "rgb", surface: null, albedoSource: "reference" }))).toEqual([]);
  });
});

describe("defineMaterial", () => {
  it("hands back a checked descriptor", () => {
    expect(defineMaterial(base).defined).toBe(true);
  });

  it("throws with every problem at once", () => {
    expect(() => defineMaterial(withChanges({ tiling: 0, gloss: 2 }))).toThrow(MaterialDescriptorError);
    try {
      defineMaterial(withChanges({ tiling: 0, gloss: 2 }));
    } catch (error) {
      const problems = (error as MaterialDescriptorError).problems;
      expect(problems.length).toBe(2);
    }
  });
});
