/**
 * The marks people left in the camp before the player arrived.
 *
 * The footprint layer only ever drew where the player walked, which is why no
 * still frame has ever shown a mark: a capture is the first second of a session
 * and nobody has walked yet. A camp that has been worked for weeks is not
 * pristine ground, so the marks that matter in a still are the ones that were
 * already there.
 *
 * They are authored as anchors rather than coordinates. A track names two ids
 * out of the level - a tent, a crate, a structure - and the expansion resolves
 * them against the same level the props are placed from. Move the crate and the
 * drag marks follow it; there is no second copy of the layout to drift, and an
 * anchor that names nothing fails a test rather than silently drawing marks
 * around the origin.
 *
 * The drag marks are the one shape here that is a story rather than a wear
 * pattern: two grooves that start a crate's width apart and converge, because a
 * load dragged by two people who turned corners does not leave a smear.
 */

/**
 * A named place in the level, optionally nudged. The offset is what lets a band
 * follow the lip of a cut without a second anchor id existing for every edge of
 * every structure: `{ anchor: "trench_west", offset: [0, -2.2] }` is the south
 * lip, and it moves with the trench.
 */
export type AnchorRef = string | { readonly anchor: string; readonly offset?: readonly [number, number] };

/** A row of prints along a path somebody walked. */
export interface TrackSpec {
  readonly kind: "track";
  readonly from: AnchorRef;
  readonly to: AnchorRef;
  /** Prints along the whole path, alternating feet. */
  readonly prints: number;
  readonly alpha: number;
  /** How far a print wanders off the line, metres. A perfectly straight track reads as a decal. */
  readonly wander?: number;
}

/** Two converging grooves where something heavy was dragged. */
export interface DragSpec {
  readonly kind: "drag";
  readonly from: AnchorRef;
  readonly to: AnchorRef;
  readonly strokes: number;
  readonly alpha: number;
  /** Groove width at the start, metres. The pair converges to a third of it. */
  readonly width: number;
  /** Length of one stroke, metres: the gaps between them are what make it read as a drag. */
  readonly length: number;
}

/** A knot of prints where people stand to work. */
export interface ClusterSpec {
  readonly kind: "cluster";
  readonly at: AnchorRef;
  readonly prints: number;
  readonly radius: number;
  readonly alpha: number;
}

/** A walked band along an edge, the apron in front of a cut. */
export interface BandSpec {
  readonly kind: "band";
  readonly from: AnchorRef;
  readonly to: AnchorRef;
  readonly width: number;
  readonly alpha: number;
  /** Prints per square metre. */
  readonly density: number;
}

/** One soft darkening: trodden ground under a canopy, not a stain. */
export interface PatchSpec {
  readonly kind: "patch";
  readonly at: AnchorRef;
  readonly radius: number;
  readonly alpha: number;
  readonly offset?: readonly [number, number];
}

export type GroundMarkSpec = TrackSpec | DragSpec | ClusterSpec | BandSpec | PatchSpec;

export interface GroundMarkSpecs {
  readonly seed: number;
  readonly marks: readonly GroundMarkSpec[];
}

/**
 * Marks the ground can carry before anyone walks on it. The footprint layer
 * reserves this many slots at the front of its buffer; past it, seeds would be
 * silently dropped, so the level test fails before that happens.
 */
export const SEED_CAPACITY = 512;

/** The marks the ground carries before anyone walks on it, per level. */
export const GROUND_MARKS: Readonly<Record<string, GroundMarkSpecs>> = {
  GIZA_FIELD_BASE: {
    seed: 0x2f6a1d,
    marks: [
      // The corridor the player spawns in. This is the ground the first still
      // frame actually contains, so it is the most heavily walked line on the
      // site: spawn to the trench lip, then round to the ladder.
      { kind: "track", from: "spawn", to: "ladder_trench", prints: 34, alpha: 0.34, wander: 0.16 },
      { kind: "track", from: "spawn", to: { anchor: "trench_west", offset: [-5.5, -2.2] }, prints: 18, alpha: 0.34, wander: 0.2 },
      // The apron: the band people stand on to work the trench's south lip and
      // the pit's north lip. Denser where the ladders land, which is what makes
      // it read as a place people stand rather than a texture.
      {
        kind: "band",
        from: { anchor: "trench_west", offset: [-5.5, -2.2] },
        to: { anchor: "trench_west", offset: [5.5, -2.2] },
        width: 1.2,
        alpha: 0.34,
        density: 3.2,
      },
      {
        kind: "band",
        from: { anchor: "pit_main", offset: [-9, -6.6] },
        to: { anchor: "pit_main", offset: [9, -6.6] },
        width: 1.1,
        alpha: 0.34,
        density: 2.8,
      },
      // Crates to the pit: the load came out of the trench and went to the rim.
      { kind: "drag", from: "crate_02", to: { anchor: "pit_main", offset: [-8, -4.4] }, strokes: 9, alpha: 0.42, width: 0.78, length: 0.62 },
      // Scuffs at every ladder foot, because that is where a boot twists.
      { kind: "cluster", at: "ladder_pit", prints: 8, radius: 0.8, alpha: 0.4 },
      { kind: "cluster", at: "ladder_trench", prints: 8, radius: 0.8, alpha: 0.4 },
      { kind: "cluster", at: "ladder_01", prints: 8, radius: 0.8, alpha: 0.4 },
      { kind: "cluster", at: "ladder_02", prints: 8, radius: 0.8, alpha: 0.4 },
      // The camp, seen when the player turns round: worn, not fresh.
      { kind: "track", from: "tent_a", to: "canopy_mess", prints: 12, alpha: 0.26, wander: 0.22 },
      { kind: "track", from: "canopy_mess", to: "table_survey", prints: 8, alpha: 0.26, wander: 0.18 },
      { kind: "track", from: "tent_b", to: "crate_plain_01", prints: 20, alpha: 0.26, wander: 0.24 },
      { kind: "track", from: "chest_trench_01", to: "table_survey", prints: 6, alpha: 0.26, wander: 0.12 },
      // The alphas above are chosen for the shape, not for the visibility. The
      // print material is unlit and blended at opacity 0.5, so a corridor print
      // at 0.34 renders at an effective 0.17: dark enough for a sole and a heel
      // to separate as two shapes at the distance the player stands, which is
      // the whole difference between a mark that says somebody walked here and a
      // stain that says the ground is dirty. The camp's own tracks are lower
      // because they are older, and the discs below are lower again because they
      // are trodden ground rather than prints.
      //
      // The barrow run: the line the spoil was carried along, from the camp
      // through the dump to the heap. Two tracks, one each way, because a
      // barrow run is walked twice as often as it is walked.
      { kind: "track", from: "canopy_mess", to: "spoil_main", prints: 40, alpha: 0.3, wander: 0.3 },
      { kind: "track", from: "spoil_main", to: { anchor: "trench_west", offset: [4.5, -2.2] }, prints: 34, alpha: 0.26, wander: 0.34 },
      // Trodden ground under the mess canopy: three soft discs, very low alpha.
      // A stain is worse than nothing, so this is wear, not dirt.
      { kind: "patch", at: "canopy_mess", radius: 2.4, alpha: 0.11, offset: [0, -0.6] },
      { kind: "patch", at: "table_survey", radius: 1.5, alpha: 0.12 },
      { kind: "patch", at: "chest_trench_01", radius: 1.1, alpha: 0.1 },
      { kind: "cluster", at: "canopy_mess", prints: 22, radius: 1.9, alpha: 0.22 },
    ],
  },
};

/**
 * The darkest a print may get after its own jitter. The table above sets the
 * intent; the jitter exists so no two prints match, and a jitter that can push a
 * mark past the point where sand reads as wet is a jitter that breaks the
 * intent. Above this a boot print stops looking like a print.
 */
const MAX_PRINT_ALPHA = 0.45;

const alphaFor = (base: number, noise: number): number => Math.min(MAX_PRINT_ALPHA, base * noise);

/** Deterministic noise: the same camp on every boot, on every machine. */
const random = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

/** Where an anchor names, in world metres. Null when it names nothing. */
export interface AnchorPoint {
  readonly x: number;
  readonly z: number;
}

export interface AnchorSource {
  readonly entities: readonly { readonly id: string; readonly position: readonly number[] }[];
  readonly structures?: readonly { readonly id: string; readonly position: readonly number[] }[];
}

/** A pseudo-anchor the level does not own: the player's own spawn point. */
export interface SpawnAnchor {
  readonly position: readonly number[];
}

/**
 * Resolves an anchor id to a point. Entity ids and structure ids share a
 * namespace here on purpose: a track that ends at a tent and a band that runs
 * along a cut should read the same way in the data.
 */
export const resolveAnchor = (ref: AnchorRef, source: AnchorSource, spawn?: SpawnAnchor): AnchorPoint | null => {
  const anchor = typeof ref === "string" ? ref : ref.anchor;
  const offset = typeof ref === "string" ? [0, 0] : (ref.offset ?? [0, 0]);
  const shifted = (point: AnchorPoint | null): AnchorPoint | null =>
    point === null ? null : { x: point.x + (offset[0] ?? 0), z: point.z + (offset[1] ?? 0) };
  if (anchor === "spawn") {
    const position = spawn?.position;
    return position === undefined ? null : shifted({ x: position[0] ?? 0, z: position[2] ?? 0 });
  }
  const entity = source.entities.find((candidate) => candidate.id === anchor);
  if (entity !== undefined) return shifted({ x: entity.position[0] ?? 0, z: entity.position[2] ?? 0 });
  const structure = source.structures?.find((candidate) => candidate.id === anchor);
  if (structure !== undefined) return shifted({ x: structure.position[0] ?? 0, z: structure.position[2] ?? 0 });
  return null;
};

/** The mark a seed turns into, in the shape the footprint layer takes. */
export type SeededMark =
  | { readonly kind: "boot"; readonly x: number; readonly z: number; readonly yaw: number; readonly alpha: number }
  | { readonly kind: "drag"; readonly x: number; readonly z: number; readonly yaw: number; readonly alpha: number; readonly length: number; readonly width: number }
  | { readonly kind: "patch"; readonly x: number; readonly z: number; readonly radius: number; readonly alpha: number };

export interface ExpandResult {
  readonly marks: readonly SeededMark[];
  /** Anchors that named nothing. Empty on a healthy level; the caller fails on it. */
  readonly unresolved: readonly string[];
}

const along = (a: AnchorPoint, b: AnchorPoint, t: number): AnchorPoint => ({
  x: a.x + (b.x - a.x) * t,
  z: a.z + (b.z - a.z) * t,
});

const yawOf = (a: AnchorPoint, b: AnchorPoint): number => (Math.atan2(b.x - a.x, b.z - a.z) * 180) / Math.PI;

/**
 * Expands the authored marks into concrete placements.
 *
 * Anchors are resolved first and collected rather than thrown on: a missing
 * anchor is reported to the caller, which can fail a test on it. Drawing marks
 * around the origin because a tent was renamed is exactly the silent-wrong
 * failure this project keeps paying for.
 */
export const expandGroundMarks = (specs: GroundMarkSpecs, source: AnchorSource, spawn?: SpawnAnchor): ExpandResult => {
  const marks: SeededMark[] = [];
  const unresolved: string[] = [];
  const next = random(specs.seed);

  const point = (ref: AnchorRef): AnchorPoint | null => {
    const resolved = resolveAnchor(ref, source, spawn);
    const name = typeof ref === "string" ? ref : ref.anchor;
    if (resolved === null && !unresolved.includes(name)) unresolved.push(name);
    return resolved;
  };

  for (const spec of specs.marks) {
    if (spec.kind === "track") {
      const from = point(spec.from);
      const to = point(spec.to);
      if (from === null || to === null) continue;
      const yaw = yawOf(from, to);
      const length = Math.hypot(to.x - from.x, to.z - from.z);
      // Two prints per stride, so a track of `prints` prints covers
      // `prints / 2` strides; the spacing follows from the path, not from a
      // constant, or a long track would have prints a metre apart.
      const spacing = length / Math.max(1, spec.prints);
      const wander = spec.wander ?? 0;
      for (let index = 0; index < spec.prints; index += 1) {
        const t = (index + 0.5) / spec.prints;
        const centre = along(from, to, t);
        const side = index % 2 === 0 ? 1 : -1;
        const lateral = side * 0.115 + (next() - 0.5) * 2 * wander;
        const forward = (next() - 0.5) * spacing * 0.4;
        const rad = (yaw * Math.PI) / 180;
        marks.push({
          kind: "boot",
          x: centre.x + Math.cos(rad) * lateral + Math.sin(rad) * forward,
          z: centre.z - Math.sin(rad) * lateral + Math.cos(rad) * forward,
          yaw: yaw + (next() - 0.5) * 14,
          alpha: alphaFor(spec.alpha, 0.75 + next() * 0.5),
        });
      }
      continue;
    }

    if (spec.kind === "drag") {
      const from = point(spec.from);
      const to = point(spec.to);
      if (from === null || to === null) continue;
      const yaw = yawOf(from, to);
      const rad = (yaw * Math.PI) / 180;
      const right = [Math.cos(rad), -Math.sin(rad)] as const;
      for (let stroke = 0; stroke < spec.strokes; stroke += 1) {
        const t = (stroke + 0.5) / spec.strokes;
        const centre = along(from, to, t);
        // The grooves start a crate's width apart and converge to a third of
        // that: two people dragging a load that turned does not leave a smear,
        // it leaves a pair that closes.
        const halfWidth = (spec.width / 2) * (1 - (2 / 3) * t);
        for (const side of [-1, 1] as const) {
          marks.push({
            kind: "drag",
            x: centre.x + right[0] * halfWidth * side,
            z: centre.z + right[1] * halfWidth * side,
            yaw: yaw + side * 2,
            alpha: alphaFor(spec.alpha, 0.85 + next() * 0.3),
            length: spec.length * (0.85 + next() * 0.3),
            width: 0.13 * (1 - 0.4 * t),
          });
        }
      }
      continue;
    }

    if (spec.kind === "cluster") {
      const at = point(spec.at);
      if (at === null) continue;
      for (let index = 0; index < spec.prints; index += 1) {
        const angle = next() * Math.PI * 2;
        const radius = Math.sqrt(next()) * spec.radius;
        marks.push({
          kind: "boot",
          x: at.x + Math.cos(angle) * radius,
          z: at.z + Math.sin(angle) * radius,
          yaw: next() * 360,
          alpha: alphaFor(spec.alpha, 0.7 + next() * 0.6),
        });
      }
      continue;
    }

    if (spec.kind === "band") {
      const from = point(spec.from);
      const to = point(spec.to);
      if (from === null || to === null) continue;
      const yaw = yawOf(from, to);
      const length = Math.hypot(to.x - from.x, to.z - from.z);
      const rad = (yaw * Math.PI) / 180;
      const right = [Math.cos(rad), -Math.sin(rad)] as const;
      const count = Math.round(length * spec.width * spec.density);
      for (let index = 0; index < count; index += 1) {
        const t = next();
        const centre = along(from, to, t);
        const lateral = (next() - 0.5) * spec.width;
        marks.push({
          kind: "boot",
          x: centre.x + right[0] * lateral,
          z: centre.z + right[1] * lateral,
          yaw: yaw + (next() - 0.5) * 90,
          alpha: alphaFor(spec.alpha, 0.6 + next() * 0.8),
        });
      }
      continue;
    }

    const at = point(spec.at);
    if (at === null) continue;
    const offset = spec.offset ?? [0, 0];
    marks.push({ kind: "patch", x: at.x + offset[0], z: at.z + offset[1], radius: spec.radius, alpha: spec.alpha });
  }

  return { marks, unresolved };
};
