/**
 * What is still unpacked in a baked level.
 *
 * The bake carries anything it does not pack through unchanged, which is honest but
 * not enough on its own: a field that carries unread data is fine, a field that
 * carries unread data nobody can see the size of is how a bake ships half a level.
 * This is the size, and it is expected to be zero.
 *
 * Collections are counted as items and anything else as a field, because a profile
 * name is not an item and counting it as one meant the number could never honestly
 * reach zero.
 */
import type { BakedLevel } from "./types.js";

export interface UnpackedSummary {
  /** The collections still carried whole, sorted. */
  readonly collections: readonly string[];
  /** How many items those collections hold in total. */
  readonly items: number;
  /** Keys carried through that are not collections: a header field the bake does not own. */
  readonly fields: readonly string[];
}

export const summarizeUnpacked = (level: BakedLevel): UnpackedSummary => {
  const collections: string[] = [];
  const fields: string[] = [];
  let items = 0;

  for (const name of Object.keys(level.rest ?? {}).sort()) {
    const value = (level.rest ?? {})[name];
    if (Array.isArray(value)) {
      collections.push(name);
      items += value.length;
    } else {
      fields.push(name);
    }
  }

  return { collections, items, fields };
};
