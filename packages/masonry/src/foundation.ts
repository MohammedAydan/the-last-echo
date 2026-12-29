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
import type { Cut, FootprintSample } from "@echo/terrain";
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
/**
 * A footprint over a cut that declares no floor.
 *
 * There is no honest label among the five for this, and the three ways to avoid
 * saying so are all wrong: skipping the null sample describes the piece from a
 * floor nobody measured, which is the `surfaceAt` default in a new place; the
 * ledge band is a real surface and this is a void; and a plausible height is the
 * zero that `cut-no-floor` exists to make impossible. So it refuses, and names
 * the void so the next person knows which placement and which cut.
 */
export class MissingFloorError extends Error {
  readonly cuts: readonly Cut[];

  constructor(footprint: FootprintSample, cuts: readonly Cut[]) {
    const where = cuts
      .map((cut) => `x ${cut.x0}-${cut.x1}, z ${cut.z0}-${cut.z1}`)
      .join(" and ");
    const voids = footprint.samples.filter((entry) => entry.kind === "cut-no-floor").length;
    super(
      `labelFor: the footprint covers ${cuts.length === 1 ? "a cut" : `${cuts.length} cuts`} with no registered floor ` +
        `(${where}); ${voids} of its ${footprint.samples.length} samples stand in the void. ` +
        "A piece cannot be labelled here until the contract has a kind for standing over a floorless cut.",
    );
    this.name = "MissingFloorError";
    this.cuts = cuts;
  }
}

/** The distinct voids a footprint stands over. */
export const missingFloorsIn = (sample: FootprintSample): readonly Cut[] => {
  const seen: Cut[] = [];
  for (const entry of sample.samples) {
    if (entry.kind !== "cut-no-floor") continue;
    if (seen.some((cut) => cut.x0 === entry.cut.x0 && cut.x1 === entry.cut.x1 && cut.z0 === entry.cut.z0 && cut.z1 === entry.cut.z1)) continue;
    seen.push(entry.cut);
  }
  return seen;
};

export const labelFor = (sample: FootprintSample, floors: readonly number[]): FoundationKind => {
  // Refused before anything is labelled when there is no measured height
  // anywhere under the footprint: nothing can stand there, and every way of
  // inventing a number for it is a defect this project has already paid for.
  //
  // Note what this deliberately does NOT refuse. `cut-no-floor` covers two
  // different things — the ledge band, which is solid ground at the top of an
  // excavation, and a true void — because the ground model registers floors and
  // not ledges. A footprint that touches the ledge and also touches a floor or
  // the plateau still has heights to reason from, and the ledge is what the
  // `cut-edge` label is for: the kit's pit stair samples ten ledge points and
  // five on the pit floor, and it is a `cut-floor` piece. Refusing on
  // `hasMissingFloor` alone would have failed the stair, which is how this line
  // was found. A footprint with no height at all is the case with no honest
  // label, and it says which void.
  //
  // The hole this comment used to record is closed. A piece placed entirely on
  // the ledge band now samples as `ledge`, which carries the plateau's height, so
  // it is not refused and falls through to `cut-edge` below, which is its honest
  // label. The pit stair still straddles the band rather than sitting on it.
  if (sample.lowest === null) throw new MissingFloorError(sample, missingFloorsIn(sample));
  // Narrowed on kind, not on the height being non-null: `cut-no-floor` carries no
  // height at all now, so reading one without matching its kind first does not
  // compile, which is the guarantee the union exists for. Every other kind has a
  // measured height, the ledge included.
  const onAFloor = sample.samples.some(
    (entry) => entry.kind !== "cut-no-floor" && onFloor(entry.height, floors),
  );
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
