import { StandardMaterial, type Texture } from "playcanvas";
import { describe, expect, it } from "vitest";
import { blendGroundSets, isTwoSetGround } from "./materials.js";

/**
 * A clone of a ground set carries what the original was wired with.
 *
 * The clipmap draws the plateau with a clone, so this is not a curiosity: if a
 * clone loses its chunks, the material that draws most of the frame silently
 * stops blending, and the only symptom is a frame that looks like a blend nobody
 * asked for.
 *
 * The engine's `Material.copy` does copy `shaderChunks` - that was settled from
 * the bundle, after it could not be settled from reading it in a hurry - but it is
 * a behaviour of this version and no visible feature should be betting on it. So
 * it is pinned here. If the engine changes under us, this test says so instead of
 * a frame going quietly two percent wrong.
 *
 * The textures are stand-ins: nothing in this path dereferences a texture, it
 * only checks for null and copies the reference, so a plain object is enough and
 * no graphics device is needed.
 */
const standIn = (): Texture => ({ name: "stand-in" }) as unknown as Texture;

const groundPair = () => {
  const plateau = new StandardMaterial();
  plateau.diffuseMap = standIn();
  const dust = new StandardMaterial();
  dust.diffuseMap = standIn();
  const gravel = new StandardMaterial();
  gravel.diffuseMap = standIn();
  gravel.normalMap = standIn();
  return { plateau, dust, gravel };
};

describe("a cloned ground set", () => {
  it("carries the chunks and the named samplers onto the clone", () => {
    const { plateau, dust, gravel } = groundPair();
    blendGroundSets(plateau, dust, gravel);
    const clone = plateau.clone();
    expect(clone).not.toBe(plateau);
    expect(clone.shaderChunks.glsl.get("diffuse")).toBe(plateau.shaderChunks.glsl.get("diffuse"));
    expect(clone.shaderChunks.glsl.get("normalMap")).toBe(plateau.shaderChunks.glsl.get("normalMap"));
    // This engine's `getParameter` hands back the stored record - `{ scopeId,
    // data }` - and not the value, so the identity worth pinning is the record's
    // `data`. Comparing the record to a texture failed on a clone that was wired
    // correctly, which is the least useful kind of red: it says the feature is
    // broken when the test is.
    const parameter = (name: string): unknown => (clone.getParameter(name) as { data: unknown }).data;
    expect(parameter("gravelAlbedo")).toBe(gravel.diffuseMap);
    expect(parameter("gravelNormal")).toBe(gravel.normalMap);
  });

  it("keeps the clone recognisable as two-set, which the guard needs", () => {
    const { plateau, dust, gravel } = groundPair();
    blendGroundSets(plateau, dust, gravel);
    const clone = plateau.clone();
    // This is the bug that cost a capture: the guard was a WeakSet, a clone is not
    // in it, and setSurfaceMetres then evicted the dust from the detail slot.
    expect(isTwoSetGround(clone)).toBe(true);
  });

  it("does not gain wiring it never had", () => {
    const plain = new StandardMaterial();
    plain.diffuseMap = standIn();
    const clone = plain.clone();
    expect(clone.shaderChunks.glsl.get("diffuse")).toBeUndefined();
    expect(isTwoSetGround(clone)).toBe(false);
  });
});
