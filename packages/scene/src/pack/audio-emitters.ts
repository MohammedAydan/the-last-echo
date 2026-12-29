/**
 * Audio emitters: the point sources a level places — a generator, a dripping pipe.
 *
 * The interesting decision here is that **one default is applied and one is not**.
 * The runtime reads `emitter.gainDb ?? 0` and `emitter.maxDistance ?? definition.maxDistance`:
 * a missing gain is a zero-decibel offset, but a missing max distance means *inherit
 * the distance from the audio event*, not "use some number". Writing a number in for
 * it would silently cut a sound off at a range nobody chose, so the bake leaves it
 * absent and the inheritance keeps working.
 *
 * That is the rule for the whole bake: a default is only applied where absent and
 * default mean the same thing. Where absent carries meaning, it survives.
 */
import { err, issue, joinPath, ok, type ContractIssue, type Result } from "@echo/shared-contracts";
import type { BakedAudioEmitter } from "../types.js";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isVec3 = (value: unknown): value is readonly [number, number, number] =>
  Array.isArray(value) && value.length === 3 && value.every((entry) => typeof entry === "number");

export const packAudioEmitters = (
  raw: unknown,
): Result<readonly BakedAudioEmitter[], readonly ContractIssue[]> => {
  if (raw === undefined) return ok([]);
  if (!Array.isArray(raw)) {
    return err([
      issue("audioEmitters", "bake.bad-audio-emitters", "audioEmitters must be an array when present"),
    ]);
  }

  const issues: ContractIssue[] = [];
  const emitters: BakedAudioEmitter[] = [];

  raw.forEach((entry, index) => {
    const path = joinPath("audioEmitters", index);
    if (!isRecord(entry)) {
      issues.push(issue(path, "bake.bad-emitter", "an audio emitter must be an object"));
      return;
    }
    const { id, event, loop } = entry;
    if (typeof id !== "string" || id.length === 0) {
      issues.push(issue(joinPath(path, "id"), "bake.missing-id", "id is required"));
      return;
    }
    if (typeof event !== "string" || event.length === 0) {
      issues.push(issue(joinPath(path, "event"), "bake.missing-event", "event is required"));
      return;
    }
    if (typeof loop !== "boolean") {
      issues.push(issue(joinPath(path, "loop"), "bake.missing-loop", "loop is required and must be a boolean"));
      return;
    }
    if (!isVec3(entry.position)) {
      issues.push(issue(joinPath(path, "position"), "bake.bad-position", "position must be three numbers"));
      return;
    }

    const gainDb = entry.gainDb;
    if (gainDb !== undefined && (typeof gainDb !== "number" || !Number.isFinite(gainDb))) {
      issues.push(issue(joinPath(path, "gainDb"), "bake.bad-gain", "gainDb must be a number"));
      return;
    }

    const maxDistance = entry.maxDistance;
    if (
      maxDistance !== undefined &&
      (typeof maxDistance !== "number" || !Number.isFinite(maxDistance) || maxDistance <= 0)
    ) {
      issues.push(
        issue(joinPath(path, "maxDistance"), "bake.bad-max-distance", "maxDistance must be a positive number"),
      );
      return;
    }

    emitters.push({
      id,
      event,
      position: [entry.position[0], entry.position[1], entry.position[2]],
      loop,
      // Zero decibels is what the runtime substitutes, so writing it changes nothing.
      gainDb: gainDb ?? 0,
      // Absent is not "unset", it is "inherit from the event definition". It stays absent.
      ...(maxDistance === undefined ? {} : { maxDistance }),
    });
  });

  if (issues.length > 0) return err(issues);
// Authoring order, not sorted. The bake used to sort every collection by id so that
  // inserting a prop changed one line. The round-trip test made that untenable:
  // ResolvedLevel hands manifest.audioZones and the rest to consumers exactly as the
  // level wrote them, so a reordered collection is a different level. Determinism
  // does not need sorting; it needs the same input to give the same output, which
  // preserving order does more simply.
  return ok(emitters);
};
