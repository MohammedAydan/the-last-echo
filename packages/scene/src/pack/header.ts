/**
 * The level header: where the player starts, and how the level is lit.
 *
 * These are not collections, and they are deliberately not "packed" the way the
 * collections are: their defaults belong to the runtime, not to the bake.
 *
 * `environment` is the case that proves the rule. Absent means "the runtime's
 * procedural sky", which is a different thing from `{}` — an empty object would
 * claim the level has no sky rather than that it did not say. So the bake copies
 * what is there, keeps it absent when it is absent, and stops it being `unknown`.
 * Filling in `fallback: "procedural"` here would move a runtime decision into the
 * build and make it impossible to change without rebaking every level.
 */
import { err, issue, joinPath, ok, type ContractIssue, type Result } from "@echo/shared-contracts";
import type { BakedEnvironment, BakedSpawn } from "../types.js";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isVec3 = (value: unknown): value is readonly [number, number, number] =>
  Array.isArray(value) && value.length === 3 && value.every((entry) => typeof entry === "number");

export const packSpawn = (raw: unknown): Result<BakedSpawn, readonly ContractIssue[]> => {
  if (!isRecord(raw)) {
    return err([issue("spawn", "bake.missing-spawn", "spawn is required and must be an object")]);
  }
  if (!isVec3(raw.position)) {
    return err([issue(joinPath("spawn", "position"), "bake.bad-position", "position must be three numbers")]);
  }
  if (typeof raw.rotationY !== "number" || !Number.isFinite(raw.rotationY)) {
    return err([
      issue(joinPath("spawn", "rotationY"), "bake.bad-rotation", "rotationY is required and must be a number"),
    ]);
  }
  return ok({
    position: [raw.position[0], raw.position[1], raw.position[2]],
    rotationY: raw.rotationY,
  });
};

/**
 * The environment block, or `null` when the level did not describe one.
 *
 * `null` is the honest value: it says "the level said nothing", which the runtime
 * answers with the procedural sky. An empty object would say something else.
 */
export const packEnvironment = (
  raw: unknown,
): Result<BakedEnvironment | null, readonly ContractIssue[]> => {
  if (raw === undefined) return ok(null);
  if (!isRecord(raw)) {
    return err([issue("environment", "bake.bad-environment", "environment must be an object when present")]);
  }
  const skyAsset = raw.skyAsset;
  if (skyAsset !== null && typeof skyAsset !== "string") {
    return err([
      issue(
        joinPath("environment", "skyAsset"),
        "bake.bad-sky-asset",
        "skyAsset is required and must be an asset id or null",
      ),
    ]);
  }
  return ok(raw as BakedEnvironment);
};

/** A profile name, or `null` when the level did not name one. */
export const packProfileName = (
  name: "environmentProfile" | "lightingProfile",
  raw: unknown,
): Result<string | null, readonly ContractIssue[]> => {
  if (raw === undefined) return ok(null);
  if (typeof raw !== "string" || raw.length === 0) {
    return err([issue(name, "bake.bad-profile", `${name} must be a non-empty string when present`)]);
  }
  return ok(raw);
};
