/**
 * Audio zones: the regions a bed plays inside.
 *
 * A zone is a box or a sphere, a profile name and a centre. The contract already
 * says what an absent centre means — the origin, which is where a whole-level bed
 * sits — so the bake writes it out rather than leaving the runtime to remember.
 */
import { err, issue, joinPath, ok, type ContractIssue, type Result } from "@echo/shared-contracts";
import type { BakedAudioZone } from "../types.js";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isVec3 = (value: unknown): value is readonly [number, number, number] =>
  Array.isArray(value) && value.length === 3 && value.every((entry) => typeof entry === "number");

const SHAPES = new Set(["box", "sphere"]);

export const packAudioZones = (
  raw: unknown,
): Result<readonly BakedAudioZone[], readonly ContractIssue[]> => {
  if (raw === undefined) return ok([]);
  if (!Array.isArray(raw)) {
    return err([issue("audioZones", "bake.bad-audio-zones", "audioZones must be an array when present")]);
  }

  const issues: ContractIssue[] = [];
  const zones: BakedAudioZone[] = [];

  raw.forEach((entry, index) => {
    const path = joinPath("audioZones", index);
    if (!isRecord(entry)) {
      issues.push(issue(path, "bake.bad-audio-zone", "an audio zone must be an object"));
      return;
    }
    const { id, shape, profile } = entry;
    if (typeof id !== "string" || id.length === 0) {
      issues.push(issue(joinPath(path, "id"), "bake.missing-id", "id is required"));
      return;
    }
    if (typeof shape !== "string" || !SHAPES.has(shape)) {
      issues.push(
        issue(joinPath(path, "shape"), "bake.bad-shape", `shape must be one of ${[...SHAPES].join(", ")}`),
      );
      return;
    }
    if (typeof profile !== "string" || profile.length === 0) {
      issues.push(issue(joinPath(path, "profile"), "bake.missing-profile", "profile is required"));
      return;
    }
    if (!isVec3(entry.bounds)) {
      issues.push(issue(joinPath(path, "bounds"), "bake.bad-bounds", "bounds must be three numbers"));
      return;
    }
    const position = entry.position;
    if (position !== undefined && !isVec3(position)) {
      issues.push(issue(joinPath(path, "position"), "bake.bad-position", "position must be three numbers"));
      return;
    }

    zones.push({
      id,
      shape: shape as BakedAudioZone["shape"],
      bounds: [entry.bounds[0], entry.bounds[1], entry.bounds[2]],
      // Absent means the origin: the contract's own default for a whole-level bed.
      position: position === undefined ? [0, 0, 0] : [position[0], position[1], position[2]],
      profile,
    });
  });

  if (issues.length > 0) return err(issues);
// Authoring order, not sorted. The bake used to sort every collection by id so that
  // inserting a prop changed one line. The round-trip test made that untenable:
  // ResolvedLevel hands manifest.audioZones and the rest to consumers exactly as the
  // level wrote them, so a reordered collection is a different level. Determinism
  // does not need sorting; it needs the same input to give the same output, which
  // preserving order does more simply.
  return ok(zones);
};
