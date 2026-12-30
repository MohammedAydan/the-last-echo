/**
 * Which slot the next print goes in, and which slots may be rewritten.
 *
 * The print buffer holds two kinds of mark in one mesh: the marks that were in
 * the ground before the player arrived, and the ring of live prints the player
 * leaves. The seeded marks sit in a reserved region at the front and are written
 * exactly once, at build time. If the walking ring could ever reach one, a
 * week-old drag mark would vanish because somebody walked past it.
 *
 * That invariant is arithmetic, so it is stated here once and tested directly
 * rather than inferred from the shape of a loop inside a renderer callback: the
 * ring advances modulo its own capacity and starts at the end of the seeded
 * region, so every slot it can return is at or past that boundary.
 */
export interface PrintSlots {
  /** Slots reserved for the marks that were already there. */
  readonly seedCount: number;
  /** Seeded slots plus live ones: the whole buffer. */
  readonly total: number;
  /** The seeded region, `[start, end)`. Written once, never again. */
  readonly seededRegion: readonly [number, number];
  /** The region the walking ring may write, `[start, end)`. */
  readonly liveRegion: readonly [number, number];
  /** The slot the next live print goes in, advancing the ring. */
  next(): number;
}

/**
 * Builds the slot policy. `seedCount` is clamped to what the caller actually
 * seeded; `liveCapacity` is the ring, and a capacity of zero is treated as one
 * so a caller that passes nothing gets a working layer rather than a division
 * by zero inside a frame callback.
 */
export const createPrintSlots = (seedCount: number, liveCapacity: number): PrintSlots => {
  const seeded = Math.max(0, Math.floor(seedCount));
  const capacity = Math.max(1, Math.floor(liveCapacity));
  let cursor = seeded;
  return {
    seedCount: seeded,
    total: seeded + capacity,
    seededRegion: [0, seeded],
    liveRegion: [seeded, seeded + capacity],
    next(): number {
      const slot = cursor;
      cursor = seeded + ((cursor - seeded + 1) % capacity);
      return slot;
    },
  };
};
