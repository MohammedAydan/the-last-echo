/**
 * The fade has to reach the material that draws, and it has to say when it does
 * not.
 *
 * The first version of the fade replaced the stock albedo chunk and returned
 * early on a two-set material. The ring is built from a clone, the guard was true
 * on it, and a frame with the fade on and off came out identical - the only thing
 * that caught it was a pixel comparison, and nothing in the code said a word. So
 * these tests are about the installation, not the maths: the maths has its own
 * file and it passed while the feature did nothing.
 */
import { describe, expect, it } from "vitest";
import { StandardMaterial } from "playcanvas";
import { installFarGroundTiling, isTwoSetGround } from "./materials.js";
import { FAR_TILE_FADE_END_M, FAR_TILE_FADE_START_M } from "./far-tile.js";

const chunkOf = (material: StandardMaterial, key: string): string | undefined =>
  (material as unknown as { shaderChunks: { glsl: { get: (k: string) => string | undefined } } }).shaderChunks.glsl.get(key);

const setChunk = (material: StandardMaterial, key: string, value: string): void => {
  (material as unknown as { shaderChunks: { glsl: { set: (k: string, v: string) => void } } }).shaderChunks.glsl.set(key, value);
};

describe("installing the fade", () => {
  it("lands in the stock albedo chunk and reports it", () => {
    const material = new StandardMaterial();
    const result = installFarGroundTiling(material);
    expect(result.installed).toBe(true);
    expect(result.twoSet).toBe(false);
    const diffuse = chunkOf(material, "diffuse") ?? "";
    expect(diffuse).toContain("farFade");
    expect(diffuse).toContain(FAR_TILE_FADE_START_M.toFixed(1));
    expect(diffuse).toContain(FAR_TILE_FADE_END_M.toFixed(1));
    expect(chunkOf(material, "normalMap") ?? "").toContain("farFade");
  });

  it("lands in a two-set chunk without replacing it", () => {
    const material = new StandardMaterial();
    material.setParameter("twoSetGround", 1);
    setChunk(material, "diffuse", "// TWO SET MARKER\nvoid getAlbedo() {\n    dAlbedo *= albedoTexture;\n}\n");
    expect(isTwoSetGround(material)).toBe(true);
    const result = installFarGroundTiling(material);
    expect(result.installed).toBe(true);
    expect(result.twoSet).toBe(true);
    const diffuse = chunkOf(material, "diffuse") ?? "";
    expect(diffuse).toContain("TWO SET MARKER");
    expect(diffuse).toContain("farFade");
    // The two-set path keeps its own normal chunk: overwriting it would drop the
    // second set's normals rather than fade them.
    expect(chunkOf(material, "normalMap")).toBeUndefined();
  });

  it("says so instead of doing nothing when there is no chunk to hook", () => {
    const material = new StandardMaterial();
    setChunk(material, "diffuse", "void getAlbedo() { dAlbedo = vec3(1.0); }\n");
    const result = installFarGroundTiling(material);
    expect(result.installed).toBe(false);
    expect(result.reason.length).toBeGreaterThan(0);
  });

  it("is idempotent", () => {
    const material = new StandardMaterial();
    installFarGroundTiling(material);
    const once = chunkOf(material, "diffuse");
    const again = installFarGroundTiling(material);
    expect(again.installed).toBe(true);
    expect(chunkOf(material, "diffuse")).toBe(once);
  });
});
