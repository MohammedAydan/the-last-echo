/**
 * What is still unpacked in a baked level.
 *
 * The bake carries the collections it does not pack yet through unchanged, which is
 * honest but not enough on its own: a field that carries unread data is fine, a
 * field that carries unread data nobody can see the size of is how a bake ships
 * half a level. This is the size, and it is expected to fall to zero.
 */
import type { BakedLevel } from "./types.js";

export interface UnpackedSummary {
  /** The collections still carried whole, sorted. */
  readonly collections: readonly string[];
  /** How many items those collections hold in total. */
  readonly items: number;
}

export const summarizeUnpacked = (level: BakedLevel): UnpackedSummary => {
  const rest = level.rest ?? {};
  const collections = Object.keys(rest).sort();
  let items = 0;
  for (const name of collections) {
    const value = rest[name];
    if (Array.isArray(value)) items += value.length;
    else items += 1;
  }
  return { collections, items };
};
