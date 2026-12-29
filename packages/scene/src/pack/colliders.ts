/**
 * Colliders: the axis-aligned boxes the player walks into.
 *
 * They stay boxes in the runtime form rather than being packed into a flat array
 * of six numbers, because the box is what every consumer wants and a packed array
 * would only move the unpacking somewhere else. Flat-and-packed is for the binary
 * form later, behind the same loader; this is the readable form it replaces.
 */
import { err, issue, joinPath, ok, type ContractIssue, type Result } from "@echo/shared-contracts";
import type { BakedCollider } from "../types.js";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isVec3 = (value: unknown): value is readonly [number, number, number] =>
  Array.isArray(value) && value.length === 3 && value.every((entry) => typeof entry === "number");

export const packColliders = (
  raw: unknown,
): Result<readonly BakedCollider[], readonly ContractIssue[]> => {
  if (raw === undefined) return ok([]);
  if (!Array.isArray(raw)) {
    return err([issue("colliders", "bake.bad-colliders", "colliders must be an array when present")]);
  }

  const issues: ContractIssue[] = [];
  const colliders: BakedCollider[] = [];

  raw.forEach((entry, index) => {
    const path = joinPath("colliders", index);
    if (!isRecord(entry)) {
      issues.push(issue(path, "bake.bad-collider", "a collider must be an object"));
      return;
    }
    const { id, surface } = entry;
    if (typeof id !== "string" || id.length === 0) {
      issues.push(issue(joinPath(path, "id"), "bake.missing-id", "id is required"));
      return;
    }
    if (typeof surface !== "string" || surface.length === 0) {
      issues.push(issue(joinPath(path, "surface"), "bake.missing-surface", "surface is required"));
      return;
    }
    if (!isVec3(entry.min) || !isVec3(entry.max)) {
      issues.push(issue(joinPath(path, "min"), "bake.bad-box", "min and max must be three numbers"));
      return;
    }
    // An inverted box is a collider that silently does nothing, which is worse
    // than a build failure: the player walks through a wall nobody can see.
    for (let axis = 0; axis < 3; axis += 1) {
      if ((entry.min[axis] as number) > (entry.max[axis] as number)) {
        issues.push(
          issue(
            joinPath(path, "min"),
            "bake.inverted-box",
            `min is greater than max on axis ${["x", "y", "z"][axis]}`,
          ),
        );
        return;
      }
    }

    colliders.push({
      id,
      min: [entry.min[0], entry.min[1], entry.min[2]],
      max: [entry.max[0], entry.max[1], entry.max[2]],
      surface,
    });
  });

  if (issues.length > 0) return err(issues);
// Authoring order, not sorted. The bake used to sort every collection by id so that
  // inserting a prop changed one line. The round-trip test made that untenable:
  // ResolvedLevel hands manifest.audioZones and the rest to consumers exactly as the
  // level wrote them, so a reordered collection is a different level. Determinism
  // does not need sorting; it needs the same input to give the same output, which
  // preserving order does more simply.
  return ok(colliders);
};
