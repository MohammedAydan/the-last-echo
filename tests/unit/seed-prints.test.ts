/**
 * What the seeded marks actually wrote into the buffers.
 *
 * These marks were invisible in three frames while every other test passed, and
 * the reason was a channel: the alpha of a seeded print was written at a stride
 * of four, which lands in the red channel and leaves the real alpha at zero. The
 * geometry was there, the mesh was in the scene, culling was off, and the marks
 * were drawn fully transparent.
 *
 * So these tests read the buffers the way the renderer does: alpha at
 * `vertex * 4 + 3`, colour in the other three, and nothing anywhere else.
 */
import { describe, expect, it } from "vitest";
import { PRINT_VERTS, SOLE_SEGMENTS, writeSeedMarks } from "../../packages/game-runtime/src/visuals/footprints.js";
import type { SeededMark } from "../../packages/game-runtime/src/visuals/ground-marks.js";

const SLOTS = 4;
const buffers = () => ({
  positions: new Float32Array(SLOTS * PRINT_VERTS * 3),
  // The layer's own initial state: colour one, alpha zero.
  colors: Float32Array.from({ length: SLOTS * PRINT_VERTS * 4 }, (_value, index) => (index % 4 === 3 ? 0 : 1)),
});

const flat = () => 0.5;

const alphaAt = (colors: Float32Array, slot: number, vertex: number): number => colors[(slot * PRINT_VERTS + vertex) * 4 + 3]!;
const redAt = (colors: Float32Array, slot: number, vertex: number): number => colors[(slot * PRINT_VERTS + vertex) * 4]!;
const yAt = (positions: Float32Array, slot: number, vertex: number): number => positions[(slot * PRINT_VERTS + vertex) * 3 + 1]!;

const boot: SeededMark = { kind: "boot", x: 1, z: 2, yaw: 0, alpha: 0.24 };
const drag: SeededMark = { kind: "drag", x: 3, z: 4, yaw: 90, alpha: 0.3, length: 0.6, width: 0.13 };
const patch: SeededMark = { kind: "patch", x: -2, z: 9, radius: 2.4, alpha: 0.11 };

describe("seeded print marks", () => {
  it("puts the alpha in the alpha channel, which is the bug that made them invisible", () => {
    const { positions, colors } = buffers();
    const written = writeSeedMarks(positions, colors, [boot], flat);
    expect(written).toBe(1);
    expect(alphaAt(colors, 0, 0)).toBeCloseTo(0.24, 6);
    // Red untouched: the value went to alpha, not to colour. Before the fix this
    // was 0.24 and the alpha was 0.
    expect(redAt(colors, 0, 0)).toBe(1);
  });

  it("fades to nothing at the rim of every fan", () => {
    const { positions, colors } = buffers();
    writeSeedMarks(positions, colors, [boot], flat);
    for (let vertex = 1; vertex <= SOLE_SEGMENTS + 1; vertex += 1) expect(alphaAt(colors, 0, vertex)).toBe(0);
  });

  it("gives a boot print a heel at four fifths of the sole's alpha", () => {
    const { positions, colors } = buffers();
    writeSeedMarks(positions, colors, [boot], flat);
    expect(alphaAt(colors, 0, SOLE_SEGMENTS + 2)).toBeCloseTo(0.24 * 0.8, 6);
  });

  it("leaves the heel fan empty for a groove and a patch", () => {
    const { positions, colors } = buffers();
    writeSeedMarks(positions, colors, [drag, patch], flat);
    for (const slot of [0, 1]) {
      for (let vertex = SOLE_SEGMENTS + 2; vertex < PRINT_VERTS; vertex += 1) {
        expect(alphaAt(colors, slot, vertex)).toBe(0);
      }
      expect(alphaAt(colors, slot, 0)).toBeGreaterThan(0);
    }
  });

  it("sits nine millimetres above the surface it was given", () => {
    const { positions, colors } = buffers();
    writeSeedMarks(positions, colors, [boot], flat);
    expect(yAt(positions, 0, 0)).toBeCloseTo(0.509, 6);
  });

  it("asks the ground for a height at every fan it writes", () => {
    const { positions, colors } = buffers();
    const asked: [number, number][] = [];
    writeSeedMarks(positions, colors, [boot, drag, patch], (x, z) => {
      asked.push([x, z]);
      return 0;
    });
    // Sole and heel for the boot, one fan for each of the other two.
    expect(asked).toHaveLength(4);
  });

  it("writes one slot per mark and no more", () => {
    const { positions, colors } = buffers();
    expect(writeSeedMarks(positions, colors, [boot, drag, patch], flat)).toBe(3);
    // The fourth slot is untouched: it belongs to the walking ring.
    for (let vertex = 0; vertex < PRINT_VERTS; vertex += 1) expect(alphaAt(colors, 3, vertex)).toBe(0);
  });
});
