/**
 * How a placed piece met the ground, and where its base goes.
 *
 * The ground answers with a surface, not a number: `createGround` reports
 * whether a point is plateau or cut, and `sampleFootprint` reports what a
 * rectangle covers. That matters because a zero from a height field cannot be
 * told apart from "there is no field here", and in one afternoon three callers
 * read it the wrong way. This module takes the tagged sample and returns the
 * label the schema records, so the decision is made once, here, and tested.
 *
 * Two rules are not obvious and both were measured on the level:
 *
 * 1. A piece that straddles a cut edge is held by the floor it overhangs, not by
 *    the lip: a footprint half over the trench and half on the plateau sits on
 *    the floor.
 * 2. A footprint whose edge lands exactly on a floor rectangle's boundary
 *    samples as outside it, because `8.5 - 1.15` is a fraction beyond the half
 *    extent in binary. Pieces keep `MIN_INSET` inside a floor rectangle; the
 *    neatly aligned edge is the one that fails.
 */
import type { FootprintSample } from "@echo/terrain";
import type { FoundationKind } from "@echo/shared-contracts";

/** Metres a footprint keeps inside a floor rectangle. See rule 2 above. */
export const MIN_INSET = 0.1;

/** How close a sample has to be to a registered floor to count as on it. */
export const FLOOR_TOLERANCE = 0.25;

/** The sink used where nothing can be sampled. Measured peaks, not guesses. */
export const FALLBACK_SINK = { plateau: 0.44, camp: 0.39 } as const;

/**
 * True when a height is a dug floor rather than the ledge band, which sits at
 * about plateau height because the relief fades out within three metres of a
 * cut edge.
 */
export const onFloor = (height: number, floors: readonly number[]): boolean =>
  floors.some((floor) => Math.abs(height - floor) <= FLOOR_TOLERANCE);

/**
 * The label for a sampled footprint.
 *
 * `floors` are the registered floor heights of the cuts the footprint touches.
 * Pass them rather than a threshold: a threshold is a number that goes stale the
 * first time an excavation is dug deeper.
 */
export const labelFor = (sample: FootprintSample, floors: readonly number[]): FoundationKind => {
  const onAFloor = sample.samples.some((entry) => onFloor(entry.height, floors));
  if (onAFloor) return "cut-floor";
  if (sample.allPlateau) return "sampled";
  // Inside a cut rectangle with no floor under it: the ledge band.
  return "cut-edge";
};

/**
 * The height a piece's base is placed at, in world metres.
 *
 * `cut-floor` stands on the lowest point of its floor rather than the average:
 * the pit floor is displaced by up to 17 cm between high and low spots, and a
 * block placed on the average floats at the troughs. `sampled` takes the lowest
 * corner for the same reason. `cut-edge` gets zero, because the field is flat
 * there by construction. `fallback-0.44` is the caller's constant, since a piece
 * that cannot sample has nothing to sample from.
 */
export const baseFor = (
  sample: FootprintSample,
  label: FoundationKind,
  fallbackSink: number = FALLBACK_SINK.plateau,
): number => {
  switch (label) {
    case "cut-floor":
    case "sampled": {
      // A sample with no height is a cut that declares no floor. There is no
      // ground to stand on and this function will not invent one.
      if (sample.lowest === null) {
        throw new Error("baseFor: the footprint has no ground under it (a cut with no registered floor)");
      }
      return sample.lowest;
    }
    case "cut-edge":
      return 0;
    case "fallback-0.44":
      return -fallbackSink;
    case "stacked":
      // A stacked piece's base is the piece below it, which no ground sample
      // can tell you. Asking this function is a bug in the caller, and a
      // plausible zero here would be the same lie as a cut that reports height 0.
      throw new Error("baseFor: a stacked piece rests on the piece below it, not on the ground");
  }
};

/** True when a footprint keeps `MIN_INSET` inside a rectangle. */
export const keepsInset = (
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  rect: { readonly x0: number; readonly x1: number; readonly z0: number; readonly z1: number },
): boolean => {
  // The epsilon is deliberate: `7 - 8.72 / 2 + 0.1` is a fraction above 2.74 in
  // binary, so an exact comparison would reject a footprint that is 0.10 m
  // inside by intent. The rule is about clearance, not about float equality.
  const e = 1e-6;
  return (
    x0 >= rect.x0 + MIN_INSET - e &&
    x1 <= rect.x1 - MIN_INSET + e &&
    z0 >= rect.z0 + MIN_INSET - e &&
    z1 <= rect.z1 - MIN_INSET + e
  );
};
