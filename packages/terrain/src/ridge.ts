/**
 * The plateau's edge: a lip, and below it a face cut in quarry benches.
 *
 * The edge is the one landform a player standing in the level actually sees
 * against the sky. It used to be a dune bank: a smooth rise from the pocket, a
 * crest, and a smooth fall to the rim. Measured from the eye at the spawn, that
 * crest is the whole skyline - it subtends -0.32 to +2.27 degrees - and the face
 * under it, the 16 m the player looks at, was a single smooth slope.
 *
 * A worked limestone edge is not a slope. It is a crest with terraces cut down
 * its face: level treads 3 to 6 m wide separated by risers of 0.8 to 2.5 m. That
 * is the shape that reads as a quarry from twenty metres, and it is the shape
 * this puts under the crest without moving the crest: the skyline is the line the
 * level already had, and everything below it gains a step.
 *
 * The tread boundaries wander by about a metre along the edge. A quarry face cut
 * by hand is not a contour line, and a set of perfectly parallel terraces reads
 * as a diagram rather than as ground.
 */
import type { Bounds } from "./relief.js";
import { RELIEF_SPAN } from "./relief.js";
import { fbm } from "./noise.js";

export interface EdgeRidgeOptions {
  /** Metres from the boundary the crest reaches its full height. */
  readonly outerMetres?: number;
  /** Metres from the boundary the crest begins. */
  readonly crestInsideMetres?: number;
  /** Metres from the boundary the benched face has come down to nothing. */
  readonly innerMetres?: number;
  /** The crest's own height range, in metres. */
  readonly crestLow?: number;
  readonly crestHigh?: number;
  /** Riser and tread of the benches cut into the face under the crest. */
  readonly riser?: number;
  readonly tread?: number;
  /** Metres the tread boundaries wander along the edge. */
  readonly wander?: number;
}

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

export const EDGE_OUTER_METRES = 5;
export const EDGE_CREST_INSIDE_METRES = 18;
export const EDGE_INNER_METRES = 34;
export const EDGE_RISER = 1.2;
export const EDGE_TREAD = 4.5;

/**
 * The height the edge adds at a point, and nothing outside its band.
 *
 * Zero at the boundary, so the far ground still meets the plateau on the line it
 * is supposed to meet it on, and zero inside 34 m, so nothing in the pocket -
 * which is 41 m from the nearest boundary - is moved by it.
 */
export const createEdgeRidge = (bounds: Bounds, options: EdgeRidgeOptions = {}): ((x: number, z: number, cell?: number) => number) => {
  const outer = options.outerMetres ?? EDGE_OUTER_METRES;
  const crestInside = options.crestInsideMetres ?? EDGE_CREST_INSIDE_METRES;
  const inner = options.innerMetres ?? EDGE_INNER_METRES;
  const crestLow = options.crestLow ?? 2.4;
  const crestHigh = options.crestHigh ?? 3.6;
  const riser = options.riser ?? EDGE_RISER;
  const tread = options.tread ?? EDGE_TREAD;
  const wander = options.wander ?? 1;
  return (x: number, z: number, _cell = 0): number => {
    const inside = Math.min(bounds.x / 2 - Math.abs(x), bounds.z / 2 - Math.abs(z));
    if (inside <= 0 || inside > inner) return 0;
    // The crest is a whole number of risers above the face, so every riser on the
    // edge is the same 1.2 m and none of them is a 0.47 m sliver where a smooth
    // crest happened to fall between two courses. It steps along the edge, which
    // is what a quarried top course does.
    const lowCourses = Math.max(2, Math.round(crestLow / riser));
    const courses = Math.max(1, Math.round((crestHigh - crestLow) / riser) + 1);
    // Sampled on the field's own 512 m coordinates, not on a 60 m square. The
    // crest this replaces was `fbm(x / 60, z / 60, 3, ...)`: the noise wraps at
    // its own period, so a 60 m coordinate meant the whole crest repeated every
    // 60 m - thirteen identical bumps along the 780 m of edge the player looks
    // at. That is the repeating notch this ground was accused of, and it was
    // real.
    const crest =
      riser * (lowCourses + Math.min(courses - 1, Math.floor(courses * fbm(x / RELIEF_SPAN, z / RELIEF_SPAN, 40, 3, 71.9))));
    // The face under the crest, cut in benches. The tread boundaries wander, so
    // the terraces are not contour lines.
    const wobble = wander * (fbm(x / RELIEF_SPAN, z / RELIEF_SPAN, 24, 2, 5.3) - 0.5) * 2;
    const along = inner - inside + wobble;
    // Inside `crestInside` of the boundary the ground is the crest itself; from
    // there in to `inner` it is the face, cut in benches, and the benches never
    // climb over the crest.
    // The benches, with the edge between two courses filleted instead of cut.
    //
    // A knife-edged staircase is a discontinuity in the derivative, and a mesh
    // that samples it at two different cells lands on two different heights: at
    // the ring boundaries the two levels disagreed by a p95 of 34 cm at 39 m,
    // 38 at 78 and 77 at 156, against 0.15 cm inside 10 m. Flattening the
    // staircase by level does not fix that, because the finer level still
    // carries the step and the two sides still disagree.
    //
    // Smoothstepping the fraction inside a course does fix it: the profile stays
    // a course of the same riser and tread, with the same mean, but its slope is
    // continuous, so both cells sample the same surface.
    const t = along / tread;
    const course = Math.floor(t);
    const f = t - course;
    const benched = riser * (course + f * f * (3 - 2 * f));
    const benches = inside <= crestInside ? crest : Math.min(crest, benched);
    const rise = smoothstep(0, outer, inside);
    return Math.max(0, benches) * rise;
  };
};
