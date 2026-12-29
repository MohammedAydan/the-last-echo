import { describe, expect, it } from "vitest";
import { validateGlb } from "./validate.js";
import { buildGlb, jpegHeader, quadGlb } from "./fixtures.js";

const codes = (bytes: Uint8Array, options = {}): readonly string[] =>
  validateGlb(bytes, options).map((issue) => issue.code);

describe("validateGlb", () => {
  it("passes a healthy quad", () => {
    expect(validateGlb(quadGlb())).toEqual([]);
  });

  it("rejects a texture whose bufferView is 0 bytes", () => {
    // The fault that shipped: a missing await on the image encode wrote an
    // empty normal map, and the surface rendered as bare leather.
    const bytes = quadGlb({ image: new Uint8Array(0) });
    expect(codes(bytes)).toContain("image.empty");
  });

  it("rejects a 4k map in a 2048 pipeline", () => {
    const bytes = quadGlb({ image: jpegHeader(4096, 4096) });
    expect(codes(bytes)).toContain("image.oversize");
  });

  it("accepts a 2k map at the cap", () => {
    expect(validateGlb(quadGlb({ image: jpegHeader(2048, 2048) }))).toEqual([]);
  });

  it("rejects a material quad whose tile is the wrong physical size", () => {
    // A quad carrying a UV span of 1 covers one metre. Declared as a 1.2 m tile,
    // the stone or the weave renders 20% small, which is the scale fault in
    // miniature.
    const bytes = quadGlb({ uvMax: 1 });
    expect(codes(bytes, { tileMeters: 1.2 })).toContain("material.tile-mismatch");
  });

  it("accepts a quad whose UV span matches its declared tile", () => {
    const bytes = quadGlb({ uvMax: 1 / 1.2 });
    expect(validateGlb(bytes, { tileMeters: 1.2 })).toEqual([]);
  });

  it("rejects indices that are not whole triangles", () => {
    const bytes = quadGlb({ indices: 4 });
    expect(codes(bytes)).toContain("mesh.index-not-triangles");
  });

  it("reports an unreadable container instead of throwing", () => {
    expect(codes(new Uint8Array([1, 2, 3, 4]))).toContain("glb.unreadable");
  });

  it("rejects a mesh with no POSITION attribute", () => {
    const json = {
      asset: { version: "2.0" },
      meshes: [{ primitives: [{ attributes: { NORMAL: 0 } }] }],
      accessors: [{ componentType: 5126, count: 3, type: "VEC3" }],
    };
    expect(codes(buildGlb(json, new Uint8Array(0)))).toContain("mesh.no-position");
  });
});
