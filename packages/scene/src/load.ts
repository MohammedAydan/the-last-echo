/**
 * The one seam between the game and the baked form.
 *
 * Today the baked form is JSON; when profiling says otherwise it becomes a packed
 * binary, and this is the only function that changes. The game never learns which
 * one it got.
 *
 * The loader does the least it can: parse, check the format version, hand back the
 * typed level. No validation, no defaulting, no reference resolution — the bake
 * already did all of that, and doing it twice is how the two forms drift.
 *
 * It does report what the bake has not packed yet, so the number is visible at the
 * moment a level is loaded rather than only in a build log.
 */
import { summarizeUnpacked, type UnpackedSummary } from "./unpacked.js";
import { BAKED_FORMAT_VERSION, type BakedLevel } from "./types.js";

export type LoadBakedResult =
  | { readonly ok: true; readonly level: BakedLevel; readonly unpacked: UnpackedSummary }
  | { readonly ok: false; readonly error: string };

export const loadBakedLevel = (bytes: string | Uint8Array): LoadBakedResult => {
  const text = typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes);

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    return { ok: false, error: `baked level is not valid JSON: ${(cause as Error).message}` };
  }

  if (typeof parsed !== "object" || parsed === null) {
    return { ok: false, error: "baked level is not an object" };
  }

  const formatVersion = (parsed as { formatVersion?: unknown }).formatVersion;
  if (formatVersion !== BAKED_FORMAT_VERSION) {
    // Loud on purpose. A build that ships an old bake next to new code is a
    // blank screen with no error if this is lenient.
    return {
      ok: false,
      error: `baked level is format ${String(formatVersion)} and this build reads ${BAKED_FORMAT_VERSION}; re-run the bake`,
    };
  }

  const level = parsed as BakedLevel;
  return { ok: true, level, unpacked: summarizeUnpacked(level) };
};
