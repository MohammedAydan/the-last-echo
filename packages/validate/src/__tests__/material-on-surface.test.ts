/**
 * Material on surface: clean on the real manifest, and it has to fail the two
 * mistakes the manifest exists to catch, on the real material names.
 */
import { describe, expect, it } from "vitest";
import { loadRepo, materialOnSurfaceRule } from "../index.js";
import type { MaterialSurfaceManifest, Repo } from "../types.js";

const repo = loadRepo();
const manifest = repo.materials;

const withSurfaces = (surfaces: MaterialSurfaceManifest["surfaces"]): Repo => ({
  ...repo,
  materials: { ...manifest, surfaces },
});

describe("material-on-surface", () => {
  it("passes the manifest as authored", () => {
    expect(materialOnSurfaceRule.run(repo)).toEqual([]);
  });

  it("declares a class for every material in the catalogue", () => {
    const materials = repo.catalog.filter((item) => item.kind === "mat").map((item) => item.assetId);
    expect(materials.length).toBeGreaterThan(0);
    for (const assetId of materials) expect(manifest.materials[assetId]).toBeDefined();
  });

  it("fails sand used as tent canvas", () => {
    const surfaces = manifest.surfaces.map((surface) =>
      surface.id === "tent.wall" ? { ...surface, material: "mat.ground.sand_ripples_01" } : surface,
    );
    const issues = materialOnSurfaceRule.run(withSurfaces(surfaces));
    const issue = issues.find((candidate) => candidate.message.includes(`surface "tent.wall"`));
    expect(issue?.severity).toBe("error");
    expect(issue?.message).toMatch(/is fabric but mat\.ground\.sand_ripples_01 may only cover ground/);
  });

  it("fails a surface whose class nobody declared", () => {
    const issues = materialOnSurfaceRule.run(
      withSurfaces([...manifest.surfaces, { id: "wall.wet", surfaceClass: "wet", material: "mat.timber.weathered_01" }]),
    );
    expect(issues.some((issue) => issue.message.includes(`"wet", which is not a declared class`))).toBe(true);
  });

  it("fails a material used with no declaration at all", () => {
    const materials = { ...manifest.materials };
    delete materials["mat.timber.weathered_01"];
    const issues = materialOnSurfaceRule.run({ ...repo, materials: { ...manifest, materials } });
    expect(issues.some((issue) => issue.message.includes("mat.timber.weathered_01 has no surface declaration"))).toBe(
      true,
    );
  });
});
