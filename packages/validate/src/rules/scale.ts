/**
 * Scale: the asset on disk is the size the author says it is.
 *
 * Every prop in this project was authored against a real object, and the export
 * rebakes the origin and rescales to metres. When that goes wrong nothing
 * complains: the crate is 2.6 times its reference, the generator is 1.6 times
 * its documented set, and the only symptom is a camp that reads as a doll's
 * house next to the player.
 *
 * The declaration lives in `assets/manifests/real-dimensions.json` with the
 * source of the number, and this rule measures the GLB's own geometry against
 * it. Missing declarations are reported for props a level actually places,
 * because an unmeasured prop is an unverified one.
 */
import { readGlbBounds } from "../glb.js";
import type { Issue, Repo, Rule } from "../types.js";

/**
 * The tolerance, and why it is two numbers.
 *
 * The export pipeline rebakes the origin to the footprint centre and rounds the
 * result to the millimetre, and a scan's bounding box includes whatever plinth
 * or bevel the capture caught, so a couple of percent per axis is noise. The
 * floor of 5 mm keeps a small prop from failing on that rounding. Anything
 * beyond either is a real rescale: the failures this rule was built on are 1.6
 * to 2.6 times over.
 */
export const SCALE_TOLERANCE_FRACTION = 0.02;
export const SCALE_TOLERANCE_METRES = 0.005;

export const scaleTolerance = (declared: number): number =>
  Math.max(declared * SCALE_TOLERANCE_FRACTION, SCALE_TOLERANCE_METRES);

const AXES = ["x", "y", "z"] as const;

export const scaleRule: Rule = {
  id: "scale",
  title: "a prop's measured size matches the real-world size it declares",
  run(repo: Repo): readonly Issue[] {
    const issues: Issue[] = [];
    const catalog = new Map(repo.catalog.map((item) => [item.assetId, item]));

    for (const [assetId, declaration] of Object.entries(repo.declarations)) {
      const path = `assets/manifests/real-dimensions.json#/assets/${assetId}`;
      const item = catalog.get(assetId);
      if (item === undefined) {
        issues.push({
          rule: "scale",
          severity: "error",
          path,
          message: `${assetId} declares a real size but is not in the asset catalogue`,
        });
        continue;
      }
      if (declaration.source.trim().length === 0) {
        issues.push({
          rule: "scale",
          severity: "error",
          path: `${path}/source`,
          message: `${assetId} declares a size without saying where the number came from`,
        });
      }
      let bounds;
      try {
        bounds = readGlbBounds(repo.bytes(item.runtimePath));
      } catch (error) {
        issues.push({
          rule: "scale",
          severity: "error",
          path: `${path}`,
          message: `${assetId} could not be measured: ${(error as Error).message}`,
        });
        continue;
      }
      if (bounds === null) {
        issues.push({
          rule: "scale",
          severity: "error",
          path,
          message: `${assetId} has no readable geometry at ${item.runtimePath}`,
        });
        continue;
      }
      const measured = [
        bounds.max[0] - bounds.min[0],
        bounds.max[1] - bounds.min[1],
        bounds.max[2] - bounds.min[2],
      ] as const;
      const wrong: string[] = [];
      for (let axis = 0; axis < 3; axis += 1) {
        const declared = declaration.meters[axis]!;
        const actual = measured[axis]!;
        const tolerance = scaleTolerance(declared);
        if (Math.abs(actual - declared) <= tolerance) continue;
        const ratio = declared === 0 ? Infinity : actual / declared;
        wrong.push(`${AXES[axis]!} ${actual.toFixed(3)} m against ${declared.toFixed(3)} m (${ratio.toFixed(2)}x)`);
      }
      if (wrong.length > 0) {
        issues.push({
          rule: "scale",
          severity: "error",
          path,
          message: `${assetId} measures ${wrong.join(", ")}; the declared source is "${declaration.source}"`,
        });
      }
    }

    // A prop the level stands in the world has to be measured. A catalogue of
    // 363 assets is not going to be declared in one pass, but every prop the
    // player can walk up to is a short list and has no excuse.
    const placed = new Set<string>();
    for (const level of repo.levels) {
      for (const entity of level.manifest.entities ?? []) placed.add(entity.asset);
    }
    for (const assetId of [...placed].sort()) {
      if (repo.declarations[assetId] !== undefined) continue;
      issues.push({
        rule: "scale",
        severity: "warning",
        path: `assets/manifests/real-dimensions.json#/assets/${assetId}`,
        message: `${assetId} is placed in a level but declares no real-world size`,
      });
    }
    return issues;
  },
};
