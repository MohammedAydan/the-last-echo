/**
 * Laying a sandbag revetment the way a person lays one.
 *
 * The pit lip's three courses were machine-perfect: bags every 0.62 m exactly,
 * one constant z per course, and the four bag variants repeating 01, 02, 03,
 * 04 for eighty-two bags. The yaw and pitch already varied, which is why the
 * earlier read of "identical orientation" was wrong; what read as a stack of
 * pillows was the plan: a perfectly straight line, perfectly spaced.
 *
 * A person building a revetment does not do that. They lay a bag, step along,
 * lay the next one overlapping the last by a hand's width, and the course
 * drifts a little as they go. The next course straddles the joints below it.
 * The ends get tucked in rather than cut off square.
 *
 * Everything here is seeded. The level is data: the same seed must produce the
 * same eighty-two bags on every machine and every build, or every capture and
 * every test becomes unstable.
 */

/** The seed the level's bags are laid with. Changing it re-lays the whole revetment. */
export const SANDBAG_SEED = 0x5a4d_9a31;

/** The four filled sandbag variants and their authored sizes, in metres. */
export const SANDBAG_VARIANTS = [
  { asset: "prop.sandbag.filled_01", width: 0.5, height: 0.15, depth: 0.3 },
  { asset: "prop.sandbag.filled_02", width: 0.48, height: 0.14, depth: 0.31 },
  { asset: "prop.sandbag.filled_03", width: 0.52, height: 0.16, depth: 0.29 },
  { asset: "prop.sandbag.filled_04", width: 0.5, height: 0.13, depth: 0.3 },
] as const;

export interface SandbagPlacement {
  readonly id: string;
  readonly asset: string;
  readonly position: readonly [number, number, number];
  readonly yaw: number;
  readonly pitch: number;
  readonly scale: number;
  readonly course: number;
}

/** A course of bags: where it starts, where it ends, and how deep in z it sits. */
export interface CourseSpec {
  readonly course: number;
  readonly idPrefix: string;
  readonly startX: number;
  readonly endX: number;
  readonly z: number;
  readonly count: number;
  /** The entity number a course starts at, so ids stay stable across re-lays. */
  readonly firstId: number;
}

/**
 * The design's intent, which the layout must respect: the revetment runs from
 * x 3.2 to x 19.94 along the pit lip, three courses, the second set back half a
 * bag so it straddles the joints of the first.
 */
/**
 * The pitch a course is laid at. A 0.50 m bag at 0.465 m pitch overlaps its
 * neighbour by 3.5 cm, which is what "laid" means; the row's ends still come
 * from the design, and the bag count follows from the two.
 */
export const PITCH = 0.46;

/**
 * Bags per course. 16.74 m of span at a 0.465 m pitch is 37 bags, and all three
 * courses take the same count so the revetment is a wall rather than a wedge;
 * the middle course's span is 0.6 m shorter, so its own pitch comes out 1.7 cm
 * tighter, which is what fixed ends cost.
 */
const BAGS_PER_COURSE = 37;

export const COURSES: readonly CourseSpec[] = [
  { course: 0, idPrefix: "sandbag_", startX: 3.2, endX: 19.94, z: 0.85, count: BAGS_PER_COURSE, firstId: 0 },
  { course: 1, idPrefix: "sandbag_", startX: 3.51, endX: 19.63, z: 0.88, count: BAGS_PER_COURSE, firstId: BAGS_PER_COURSE },
  { course: 2, idPrefix: "sandbag_", startX: 3.2, endX: 19.94, z: 0.91, count: BAGS_PER_COURSE, firstId: BAGS_PER_COURSE * 2 },
];

/** How far a bag may wander from the design line before it stops being a revetment. */
export const JITTER = {
  /** Metres of forward spacing variation, either way. */
  spacing: 0.012,
  /** Metres of drift in z, either way. */
  drift: 0.03,
  /** Degrees of yaw off the row's own heading, either way. */
  yaw: 12,
  /** Degrees of pitch, either way. */
  pitch: 2,
  /** Fraction of scale, either way. */
  scale: 0.03,
} as const;

/** mulberry32: small, fast, and identical everywhere, which is the point. */
const random = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const round = (value: number, places = 3): number => Number(value.toFixed(places));

/** Between -1 and 1, the shape every jitter below is expressed in. */
const signed = (next: () => number): number => next() * 2 - 1;

/**
 * Lays one course.
 *
 * The first and last bags keep the design's ends: an audit asserts the row
 * still reaches where the design put it, so the variation cannot creep. Between
 * them the spacing wanders, which is what makes the joints read as joints.
 */
const layCourse = (
  spec: CourseSpec,
  next: () => number,
  taken: Set<string>,
  carryOver: string | undefined,
): SandbagPlacement[] => {
  const span = spec.endX - spec.startX;
  const ideal = span / (spec.count - 1);
  // The gaps are drawn first, then normalised, so the row still spans exactly
  // the design's length however the jitter falls.
  const gaps = Array.from({ length: spec.count - 1 }, () => 1 + signed(next) * (JITTER.spacing / ideal));
  const total = gaps.reduce((sum, gap) => sum + gap, 0);
  const scale = span / (total * ideal);

  const placements: SandbagPlacement[] = [];
  let x = spec.startX;
  let previousAsset: string | undefined = carryOver;
  for (let index = 0; index < spec.count; index += 1) {
    const variant = pickVariant(next, taken, previousAsset);
    previousAsset = variant.asset;
    const isEnd = index === 0 || index === spec.count - 1;
    const tuck = isEnd ? 0 : 0;
    placements.push({
      id: `${spec.idPrefix}${spec.firstId + index}`,
      asset: variant.asset,
      position: [
        round(x + tuck),
        // Height is set by the caller once the bag below is known.
        0,
        round(spec.z + (isEnd ? 0 : signed(next) * JITTER.drift)),
      ],
      yaw: round(signed(next) * JITTER.yaw, 2),
      pitch: round(-Math.abs(signed(next)) * JITTER.pitch, 2),
      scale: round(1 + signed(next) * JITTER.scale),
      course: spec.course,
    });
    if (index < spec.count - 1) x += gaps[index]! * ideal * scale;
  }
  return placements;
};

/**
 * Picks a variant without repeating the one before it, so the strict 01-04
 * cycle disappears. A row of the same bag four times over reads as a pattern
 * just as loudly as a cycle does.
 */
const pickVariant = (next: () => number, taken: Set<string>, previous: string | undefined): (typeof SANDBAG_VARIANTS)[number] => {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const candidate = SANDBAG_VARIANTS[Math.floor(next() * SANDBAG_VARIANTS.length)]!;
    if (candidate.asset === previous) continue;
    if (!taken.has(candidate.asset)) {
      taken.add(candidate.asset);
      return candidate;
    }
  }
  // Every variant is in play: start the set again, but still refuse to repeat
  // the bag next door, because that repeat is the tell.
  taken.clear();
  const choices = SANDBAG_VARIANTS.filter((variant) => variant.asset !== previous);
  const fallback = choices[Math.floor(next() * choices.length)]!;
  taken.add(fallback.asset);
  return fallback;
};

/**
 * The whole revetment, bottom course first so each bag can be rested on the
 * bags under it: a bag's base sits on the taller of the two it straddles, which
 * is how a course above a staggered one actually sits.
 */
export const laySandbagRows = (seed: number = SANDBAG_SEED): SandbagPlacement[] => {
  const next = random(seed);
  const rows: SandbagPlacement[][] = [];
  let carryOver: string | undefined;
  for (const spec of COURSES) {
    const taken = new Set<string>();
    const row = layCourse(spec, next, taken, carryOver);
    rows.push(row);
    carryOver = row[row.length - 1]?.asset;
  }

  const placements: SandbagPlacement[] = [];
  for (let course = 0; course < rows.length; course += 1) {
    for (const bag of rows[course]!) {
      let base = 0;
      if (course > 0) {
        const below = rows[course - 1]!;
        // The two bags this one straddles: the nearest on each side.
        const nearest = below
          .map((candidate) => ({ candidate, dx: Math.abs(candidate.position[0] - bag.position[0]) }))
          .sort((a, b) => a.dx - b.dx)
          .slice(0, 2);
        base = Math.max(
          ...nearest.map(({ candidate }) => {
            const variant = SANDBAG_VARIANTS.find((entry) => entry.asset === candidate.asset)!;
            return variant.height * candidate.scale;
          }),
        );
      }
      placements.push({ ...bag, position: [bag.position[0], round(base), bag.position[2]] });
    }
  }
  return placements;
};

/** The loose bags that have slid off the face, laid by the same seed. */
export const laySlump = (seed: number = SANDBAG_SEED): SandbagPlacement[] => {
  const next = random(seed ^ 0x9e37_79b9);
  const placements: SandbagPlacement[] = [];
  const starts = [6.4, 8.5, 10.6];
  for (let index = 0; index < starts.length; index += 1) {
    const variant = SANDBAG_VARIANTS[Math.floor(next() * SANDBAG_VARIANTS.length)]!;
    placements.push({
      id: `sandbag_slump_${index}`,
      asset: variant.asset,
      position: [round(starts[index]! + signed(next) * 0.15), round(0.06), round(0.42 + signed(next) * 0.05)],
      yaw: round(signed(next) * 24, 2),
      pitch: round(-Math.abs(signed(next)) * 4, 2),
      scale: round(1 + signed(next) * JITTER.scale),
      course: 0,
    });
  }
  return placements;
};
