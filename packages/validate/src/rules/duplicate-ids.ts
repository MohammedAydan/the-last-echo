/**
 * Duplicate ids: a stable id identifies one thing.
 *
 * Level ids are the contract between the data, the save file and the story
 * flags. Two entities sharing an id means a save restores the wrong prop and a
 * flag fires twice, and neither shows up in the frame until it is expensive.
 */
import type { Issue, Repo, Rule } from "../types.js";

const duplicates = (values: readonly string[]): string[] => {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return [...repeated].sort();
};

export const duplicateIdsRule: Rule = {
  id: "duplicate-ids",
  title: "asset, licence, entity and structure ids are unique where they must be",
  run(repo: Repo): readonly Issue[] {
    const issues: Issue[] = [];

    for (const assetId of duplicates(repo.registry.map((asset) => asset.assetId))) {
      issues.push({
        rule: "duplicate-ids",
        severity: "error",
        path: `assets/manifests/asset-registry.json#/assets/${assetId}`,
        message: `${assetId} appears more than once in the asset registry`,
      });
    }
    for (const assetId of duplicates(repo.catalog.map((item) => item.assetId))) {
      issues.push({
        rule: "duplicate-ids",
        severity: "error",
        path: `assets/manifests/asset-catalog.json#/items/${assetId}`,
        message: `${assetId} appears more than once in the asset catalogue`,
      });
    }
    for (const recordId of duplicates(repo.licenceRows.map((row) => row.asset_id ?? ""))) {
      issues.push({
        rule: "duplicate-ids",
        severity: "error",
        path: `assets/licenses/ASSET_LICENSES.csv#${recordId}`,
        message: `licence record ${recordId} appears more than once`,
      });
    }

    // Entity ids are the save file's handle on a prop, and a save belongs to one
    // level, so a repeat inside a level is the bug: the second prop is
    // unreachable and the first one restores twice. The test levels reuse the
    // Giza recorder prop's id, which is a warning rather than a failure: it is
    // how a fixture names a prop, not a broken save.
    const firstLevelOf = new Map<string, string>();
    for (const level of repo.levels) {
      const seenHere = new Set<string>();
      for (const entity of level.manifest.entities ?? []) {
        if (seenHere.has(entity.id)) {
          issues.push({
            rule: "duplicate-ids",
            severity: "error",
            path: `${level.path}#/entities/${entity.id}`,
            message: `entity id "${entity.id}" appears more than once in ${level.path}`,
          });
          continue;
        }
        seenHere.add(entity.id);
        const previous = firstLevelOf.get(entity.id);
        if (previous === undefined) {
          firstLevelOf.set(entity.id, level.path);
        } else if (previous !== level.path) {
          issues.push({
            rule: "duplicate-ids",
            severity: "warning",
            path: `${level.path}#/entities/${entity.id}`,
            message: `entity id "${entity.id}" is also used in ${previous}; a save that restores it will not know which level it belongs to`,
          });
        }
      }
      for (const structureId of duplicates((level.manifest.structures ?? []).map((structure) => structure.id))) {
        issues.push({
          rule: "duplicate-ids",
          severity: "error",
          path: `${level.path}#/structures/${structureId}`,
          message: `structure id "${structureId}" appears more than once in ${level.path}`,
        });
      }
      const structures = new Set((level.manifest.structures ?? []).map((structure) => structure.id));
      for (const entity of level.manifest.entities ?? []) {
        if (!structures.has(entity.id)) continue;
        issues.push({
          rule: "duplicate-ids",
          severity: "error",
          path: `${level.path}#/entities/${entity.id}`,
          message: `entity "${entity.id}" collides with a structure of the same id`,
        });
      }
    }
    return issues;
  },
};
