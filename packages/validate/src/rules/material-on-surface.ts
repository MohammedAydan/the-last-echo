/**
 * Material on surface: a material covers the surface it was authored for.
 *
 * The library's materials are scans of one surface each: coarse jute is tent
 * canvas, a sandstone block set is a wall, sand is a floor. Applying one to the
 * wrong class is not a crash, it is a wall that reads as a beach, and it is the
 * kind of mistake that survives review because every individual asset looks
 * fine.
 *
 * The contract lives in `assets/manifests/material-surfaces.json`: the closed
 * set of surface classes, the classes each material may cover, and which
 * material is assigned to each surface the game draws.
 */
import type { Issue, Repo, Rule } from "../types.js";

export const materialOnSurfaceRule: Rule = {
  id: "material-on-surface",
  title: "materials cover only the surface classes they were authored for",
  run(repo: Repo): readonly Issue[] {
    const issues: Issue[] = [];
    const manifest = repo.materials;
    const classes = new Set(manifest.surfaceClasses);
    const materials = new Map(repo.catalog.filter((item) => item.kind === "mat").map((item) => [item.assetId, item]));

    // A material with no declaration has no surface it may cover, so nothing
    // may be assigned to it and nothing can check it.
    for (const [assetId, declared] of Object.entries(manifest.materials)) {
      const path = `assets/manifests/material-surfaces.json#/materials/${assetId}`;
      if (!materials.has(assetId)) {
        issues.push({
          rule: "material-on-surface",
          severity: "error",
          path,
          message: `${assetId} is declared for surfaces but is not a material in the asset catalogue`,
        });
        continue;
      }
      if (declared.length === 0) {
        issues.push({
          rule: "material-on-surface",
          severity: "error",
          path,
          message: `${assetId} declares no surface class, so nothing may use it`,
        });
      }
      for (const surfaceClass of declared) {
        if (classes.has(surfaceClass)) continue;
        issues.push({
          rule: "material-on-surface",
          severity: "error",
          path,
          message: `${assetId} declares surface class "${surfaceClass}", which is not in the manifest's own list`,
        });
      }
    }
    for (const assetId of [...materials.keys()].sort()) {
      if (manifest.materials[assetId] !== undefined) continue;
      issues.push({
        rule: "material-on-surface",
        severity: "error",
        path: `assets/manifests/material-surfaces.json#/materials/${assetId}`,
        message: `material ${assetId} has no surface declaration, so its use is unverified`,
      });
    }

    const surfaces = new Set<string>();
    for (const surface of manifest.surfaces) {
      const path = `assets/manifests/material-surfaces.json#/surfaces/${surface.id}`;
      if (surfaces.has(surface.id)) {
        issues.push({
          rule: "material-on-surface",
          severity: "error",
          path,
          message: `surface "${surface.id}" is assigned twice`,
        });
      }
      surfaces.add(surface.id);
      if (!classes.has(surface.surfaceClass)) {
        issues.push({
          rule: "material-on-surface",
          severity: "error",
          path,
          message: `surface "${surface.id}" is class "${surface.surfaceClass}", which is not a declared class`,
        });
      }
      const allowed = manifest.materials[surface.material];
      if (allowed === undefined) {
        issues.push({
          rule: "material-on-surface",
          severity: "error",
          path,
          message: `surface "${surface.id}" uses ${surface.material}, which declares no surfaces`,
        });
        continue;
      }
      if (!allowed.includes(surface.surfaceClass)) {
        issues.push({
          rule: "material-on-surface",
          severity: "error",
          path,
          message: `surface "${surface.id}" is ${surface.surfaceClass} but ${surface.material} may only cover ${allowed.join(", ")}`,
        });
      }
    }
    return issues;
  },
};
