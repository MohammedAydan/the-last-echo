/**
 * The loader is the floor under every rule: if it silently reads half the
 * registry, the rules report on half a repository and look green.
 */
import { describe, expect, it } from "vitest";
import { loadRepo, readGlbBounds } from "../index.js";

const repo = loadRepo();

describe("repo", () => {
  it("reads the registry, catalogue and licence CSV", () => {
    expect(repo.registry.length).toBeGreaterThan(300);
    expect(repo.catalog.length).toBeGreaterThan(100);
    expect(repo.licenceRows.length).toBeGreaterThan(300);
    expect(repo.levels.length).toBeGreaterThan(0);
  });

  it("keeps quoted commas in the licence CSV intact", () => {
    const row = repo.licenceRows.find((candidate) => (candidate.redistribution_notes ?? "").includes(","));
    expect(row).toBeDefined();
    expect(Object.keys(row!).length).toBe(Object.keys(repo.licenceRows[0]!).length);
  });

  it("measures a GLB from the repository's own bytes", () => {
    const item = repo.catalog.find((candidate) => candidate.runtimePath.endsWith(".glb"))!;
    const bounds = readGlbBounds(repo.bytes(item.runtimePath));
    expect(bounds).not.toBeNull();
    expect(bounds!.max[1] - bounds!.min[1]).toBeGreaterThan(0);
  });

  it("reads the two manifests the rules depend on", () => {
    expect(Object.keys(repo.declarations).length).toBeGreaterThan(0);
    expect(repo.materials.surfaceClasses.length).toBeGreaterThan(0);
    expect(repo.materials.surfaces.length).toBeGreaterThan(0);
  });
});
