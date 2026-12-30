/**
 * Course heights, as one function rather than two numbers.
 *
 * Two published figures described the Great Pyramid's casing and looked like a
 * contradiction until they were read as different courses: Lightbody (JAEA 1,
 * 2016, pp. 39-56) measured a surviving casing stone at 65 x 52 x 93 cm with the
 * back tapered to 51, and the course heights run from about 1.46 m at the base to
 * 0.52 m at the top. The paper says course heights vary in cycles with the
 * quarry beds, and it flags the 1.46 m figure as read off a chart rather than
 * measured, so this is an approximation the function absorbs: if the true base
 * course is 1.20 m, only the first three values move.
 *
 * Everything else in the kit derives from this: length from height, depth from
 * index. One parameter, `courseHeight(index)`, and no second constant to keep in
 * step.
 */

/** Height of the shortest course, at the top. Measured. */
export const COURSE_TOP = 0.52;

/** Height of the longest course, at the base. Approximate; see the note above. */
export const COURSE_BASE = 1.46;

/** Depth of a base-course block, front to back. Measured at 0.93 m. */
export const BLOCK_DEPTH = 0.93;

/** How far the back tapers in over the courses, as a fraction of the depth. */
export const DEPTH_TAPER = 0.4;

/** Courses over which the taper completes. */
const TAPER_COURSES = 20;

/**
 * Height of course `index`, in metres, with the periodic wobble that stands in
 * for quarry-bed cycling.
 */
export const courseHeight = (index: number): number => {
  const decay = Math.exp(-index / 6);
  const wobble = 1 + 0.1 * Math.sin(1.7 * index);
  return COURSE_TOP + (COURSE_BASE - COURSE_TOP) * decay * wobble;
};

/** Front-to-back depth of course `index`, in metres. Tapers 0.93 to 0.56. */
export const courseDepth = (index: number): number =>
  BLOCK_DEPTH * (1 - DEPTH_TAPER * Math.min(index / TAPER_COURSES, 1));

/**
 * Length of a block in course `index`, in metres.
 *
 * `pick` is the generator's seeded value in [0, 1); the ratio is 1.5 to 2.5
 * times the height, which is what the base courses show: 1 m high blocks laid
 * 2.5 m long.
 */
export const blockLength = (index: number, pick: number): number => {
  const clamped = Math.min(1, Math.max(0, pick));
  return courseHeight(index) * (1.5 + clamped);
};

export interface Course {
  readonly index: number;
  readonly height: number;
  readonly depth: number;
  /** Distance from the bottom of the run to the top of this course. */
  readonly top: number;
}

/**
 * The courses a cut of `depth` metres exposes, bottom first.
 *
 * A 2.8 m excavation exposes two courses (1.46 + 1.40 = 2.85 m), not four: the
 * pit's wall is two bands of megaliths, and a design that assumes smaller blocks
 * is arguing with the arithmetic.
 */
export const coursesFor = (depth: number): readonly Course[] => {
  const courses: Course[] = [];
  let top = 0;
  for (let index = 0; top < depth; index += 1) {
    const height = courseHeight(index);
    top += height;
    courses.push({ index, height, depth: courseDepth(index), top });
  }
  return courses;
};
