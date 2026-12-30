/**
 * The marks the camp carries before the player walks on it.
 *
 * Two things are load bearing here and neither is visible in a unit test: that
 * the anchors name something in the level that actually exists, and that the
 * drag marks stay two grooves that converge instead of degrading into a smear.
 * Both are checked against the real level file, because a mark anchored to a
 * renamed crate draws nothing and says nothing.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  GROUND_MARKS,
  SEED_CAPACITY,
  expandGroundMarks,
  resolveAnchor,
  type SeededMark,
} from "../../packages/game-runtime/src/visuals/ground-marks.js";

interface LevelFile {
  readonly levelId: string;
  readonly spawn: { readonly position: readonly number[] };
  readonly entities: readonly { readonly id: string; readonly position: readonly number[] }[];
  readonly structures?: readonly { readonly id: string; readonly position: readonly number[] }[];
}

const level = JSON.parse(
  readFileSync(new URL("../../levels/giza/GIZA_FIELD_BASE.level.json", import.meta.url), "utf8"),
) as LevelFile;

const spec = GROUND_MARKS[level.levelId];
if (spec === undefined) throw new Error(`no ground marks authored for ${level.levelId}`);

const expand = () =>
  expandGroundMarks(spec, { entities: level.entities, structures: level.structures ?? [] }, { position: level.spawn.position });

describe("the ground marks", () => {
  it("are authored for the level that exists", () => {
    expect(spec.marks.length).toBeGreaterThan(10);
  });

  it("anchor to something real: no id in the spec is a typo", () => {
    const { unresolved } = expand();
    expect(unresolved).toEqual([]);
  });

  it("fit in the slots reserved for them, so nothing is silently dropped", () => {
    const { marks } = expand();
    expect(marks.length).toBeLessThanOrEqual(SEED_CAPACITY);
    // A camp this size is a few hundred marks, not a few: if this drops to
    // dozens, half the spec stopped resolving.
    expect(marks.length).toBeGreaterThan(150);
  });

  it("are the same marks on every boot, so a capture is reproducible", () => {
    expect(expand().marks).toEqual(expand().marks);
  });

  it("put a track where the player spawns and looks, not only in the camp", () => {
    const { marks } = expand();
    const spawn = level.spawn.position;
    const near = marks.filter((mark) => Math.hypot(mark.x - (spawn[0] ?? 0), mark.z - (spawn[2] ?? 0)) < 12);
    expect(near.length).toBeGreaterThan(20);
  });

  it("leave the drag marks converging, which is the whole point of them", () => {
    const { marks } = expand();
    const drags = marks.filter((mark): mark is Extract<SeededMark, { kind: "drag" }> => mark.kind === "drag");
    expect(drags.length).toBeGreaterThan(8);
    // Group into strokes by proximity along the path: each stroke contributes
    // one left groove and one right groove, and the pair must close as it goes.
    const crate = resolveAnchor("crate_02", { entities: level.entities })!;
    const rim = { x: 4, z: 2.6 };
    const distanceFromStart = (mark: SeededMark) => Math.hypot(mark.x - crate.x, mark.z - crate.z);
    const sorted = [...drags].sort((a, b) => distanceFromStart(a) - distanceFromStart(b));
    const pairs: [number, number][] = [];
    for (let index = 0; index + 1 < sorted.length; index += 2) {
      const a = sorted[index]!;
      const b = sorted[index + 1]!;
      pairs.push([Math.hypot(a.x - b.x, a.z - b.z), distanceFromStart(a)]);
    }
    const first = pairs[0]!;
    const last = pairs[pairs.length - 1]!;
    expect(last[1]).toBeGreaterThan(first[1]);
    // Converging: the last pair is closer together than the first, and both are
    // still two grooves rather than one line.
    expect(last[0]).toBeLessThan(first[0]);
    // Measured end point is 0.289 m. The floor is 0.2 rather than "greater than
    // zero" so an edit that quietly collapses the pair into one groove fails
    // here instead of looking like a slightly tidier drag mark in a frame.
    expect(last[0]).toBeGreaterThan(0.2);
    void rim;
  });

  it("keep prints dark enough to read and light enough not to look wet", () => {
    const { marks } = expand();
    const prints = marks.filter((mark) => mark.kind !== "patch");
    // Above the old value, which drew soft smudges, and below the point where a
    // print on sand reads as wet ground rather than as a print.
    for (const print of prints) {
      expect(print.alpha).toBeGreaterThan(0.15);
      expect(print.alpha).toBeLessThanOrEqual(0.45);
    }
  });

  it("keep the canopy darkening faint enough to be wear and not a stain", () => {
    const { marks } = expand();
    const patches = marks.filter((mark): mark is Extract<SeededMark, { kind: "patch" }> => mark.kind === "patch");
    expect(patches.length).toBeGreaterThanOrEqual(3);
    for (const patch of patches) {
      expect(patch.alpha).toBeLessThanOrEqual(0.14);
      expect(patch.radius).toBeGreaterThan(1);
    }
  });
});
