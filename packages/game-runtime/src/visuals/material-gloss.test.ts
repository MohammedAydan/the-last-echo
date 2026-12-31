/**
 * The roughness a generated ground material actually reads.
 *
 * The far ground rendered as a mirror: its gloss map was the normal map's alpha,
 * which normalTexture writes as 255 in every texel, so the material read gloss
 * 1.0 - roughness 0 - while descriptors.ts declares 0.85 to 0.95 for sand. The
 * gloss texture that was generated for it went unread, and nothing compared the
 * value the generator writes with the value the material reads.
 *
 * These tests compare them. The first one fails if the material is pointed back at
 * the normal's alpha; the rest fail if the numbers in the map stop matching the
 * range the descriptor declares.
 */
import { describe, expect, it } from "vitest";
import { materialById } from "@echo/material";
import { glossField } from "./surface-fields.js";
import { sampleField } from "./textures.js";
import { makeMaterial, type Surface } from "./materials.js";
import type { Texture } from "playcanvas";

/** Three distinguishable stand-ins: the wiring is what is under test, not the pixels. */
const fake = (label: string): Texture => ({ label }) as unknown as Texture;

const surface: Surface = { colour: fake("colour"), normal: fake("normal"), gloss: fake("gloss") };

describe("a generated ground material reads its gloss from the gloss map", () => {
  const descriptor = materialById("sand");
  const material = makeMaterial(surface, descriptor, null);

  it("does not take the gloss out of the normal map's alpha", () => {
    // normalTexture writes alpha 255 everywhere, so this is gloss 1.0 for every
    // texel and every generated surface renders at roughness 0.
    expect(material.glossMap).not.toBe(surface.normal);
  });

  it("takes it out of the gloss map's red channel, where glossField puts it", () => {
    expect(material.glossMap).toBe(surface.gloss);
    expect(material.glossMapChannel).toBe("r");
    // The map carries the value; the scalar is the ceiling that multiplies it.
    expect(material.gloss).toBe(1);
    expect(material.glossInvert).toBe(false);
  });

  it("lands inside the roughness range descriptors.ts declares for sand", () => {
    const declared = descriptor.channels.roughness;
    const heights = sampleField(64, (u, v) => (Math.sin(u * 12) + Math.cos(v * 9)) * 0.5 + 0.5);
    const gloss = glossField(heights, 64, declared.min, declared.max);
    // The shader computes dGlossiness = gloss * mapValue, and roughness = 1 - that.
    let low = Infinity;
    let high = -Infinity;
    for (const value of gloss) {
      const roughness = 1 - value * material.gloss;
      if (roughness < low) low = roughness;
      if (roughness > high) high = roughness;
    }
    expect(low).toBeCloseTo(declared.min, 6);
    expect(high).toBeCloseTo(declared.max, 6);
    // The value the normal map's alpha used to hand the shader: 1.0 in every
    // texel, which is roughness 0. The map must not be that constant.
    expect(Math.min(...gloss)).toBeLessThan(0.99);
  });
});
