/**
 * Transform: an entity's scale is a number that keeps it in the world.
 *
 * Unreal's Map Check flags a zero or negative scale because the actor does not
 * error, it disappears: the mesh collapses to a point, or turns inside out and
 * is culled, and the level still loads and still validates against its schema.
 * A negative scale also flips the winding, so the prop draws with its faces
 * backwards rather than not at all.
 *
 * The schema cannot catch this: `scale` is a number, and 0 is a number. The
 * range warning is here for the same reason: a prop at 12x is not a crash, it is
 * a crate the size of the camp, and it is worth a second look before it ships.
 */
import type { Issue, Repo, Rule } from "../types.js";

/** Beyond this, a prop is almost certainly a units mistake, not a design. */
const EXTREME_SCALE = 5;

export const transformRule: Rule = {
  id: "transform",
  title: "every placed entity has a scale that keeps it in the world",
  run(repo: Repo): readonly Issue[] {
    const issues: Issue[] = [];
    for (const level of repo.levels) {
      for (const entity of level.manifest.entities ?? []) {
        const path = `${level.path}#/entities/${entity.id}/scale`;
        const scale = entity.scale ?? 1;
        if (!Number.isFinite(scale)) {
          issues.push({
            rule: "transform",
            severity: "error",
            path,
            message: `entity "${entity.id}" has scale ${scale}, which is not a number the runtime can draw`,
          });
          continue;
        }
        if (scale <= 0) {
          issues.push({
            rule: "transform",
            severity: "error",
            path,
            message: `entity "${entity.id}" has scale ${scale}: a zero or negative scale makes the prop vanish or draw inside out, and nothing else reports it`,
          });
          continue;
        }
        if (scale > EXTREME_SCALE || scale < 1 / EXTREME_SCALE) {
          issues.push({
            rule: "transform",
            severity: "warning",
            path,
            message: `entity "${entity.id}" has scale ${scale}, which is far from the authored size; check it is not a units mistake`,
          });
        }
      }
    }
    return issues;
  },
};
