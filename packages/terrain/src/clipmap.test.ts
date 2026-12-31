import { describe, expect, it } from "vitest";
import { buildClipmap, clipmapStats, DEFAULT_CLIPMAP, levelLayout, type Rect } from "./clipmap.js";
import { createRelief } from "./relief.js";
import { createRipples, DEFAULT_RIPPLES } from "./ripples.js";

const height = createRipples(
  createRelief({ bounds: { x: 800, z: 120 } }),
  { ...DEFAULT_RIPPLES, centre: [0, 0] },
);

const BOUNDS: Rect = { x0: -400, x1: 400, z0: -60, z1: 60 };
const options = { centre: [0, 0] as const, bounds: BOUNDS, height };

describe("clipmap", () => {
  it("costs one buffer per level, whatever the plateau's size", () => {
    const levels = buildClipmap(options);
    const stats = clipmapStats(levels);
    expect(stats.drawCalls).toBe(levels.length);
    expect(stats.levels).toBe(levelLayout(DEFAULT_CLIPMAP).length);
    // The naive refinement of a tensor grid cut the whole plateau into
    // 1,600 x 240 cells. The clipmap must stay orders of magnitude below it.
    expect(stats.quads).toBeLessThan(20000);
  });

  it("reaches the configured radius with the outermost level", () => {
    const layout = levelLayout(DEFAULT_CLIPMAP);
    const outer = layout[layout.length - 1];
    expect(outer).toBeDefined();
    expect((outer?.span ?? 0) / 2).toBeGreaterThanOrEqual(DEFAULT_CLIPMAP.reach);
  });

  it("draws nothing outside the plateau", () => {
    for (const level of buildClipmap(options)) {
      for (let i = 0; i < level.positions.length; i += 3) {
        const x = level.positions[i] as number;
        const z = level.positions[i + 2] as number;
        expect(x).toBeGreaterThanOrEqual(BOUNDS.x0);
        expect(x).toBeLessThanOrEqual(BOUNDS.x1);
        expect(z).toBeGreaterThanOrEqual(BOUNDS.z0);
        expect(z).toBeLessThanOrEqual(BOUNDS.z1);
      }
    }
  });

  it("leaves the cuts open", () => {
    const cut: Rect = { x0: -8, x1: 8, z0: -4, z1: 4 };
    const levels = buildClipmap({ ...options, cuts: [cut] });
    let inside = 0;
    for (const level of levels) {
      for (let i = 0; i < level.positions.length; i += 3) {
        const x = level.positions[i] as number;
        const z = level.positions[i + 2] as number;
        if (x > cut.x0 && x < cut.x1 && z > cut.z0 && z < cut.z1) inside += 1;
      }
    }
    expect(inside).toBe(0);
  });

  it("meets the far ground at zero height, so the join cannot crack", () => {
    const levels = buildClipmap(options);
    const edgeHeights: number[] = [];
    for (const level of levels) {
      for (let i = 0; i < level.positions.length; i += 3) {
        const x = level.positions[i] as number;
        const z = level.positions[i + 2] as number;
        const onEdge = Math.abs(x - BOUNDS.x0) < 1e-6 || Math.abs(x - BOUNDS.x1) < 1e-6
          || Math.abs(z - BOUNDS.z0) < 1e-6 || Math.abs(z - BOUNDS.z1) < 1e-6;
        if (onEdge) edgeHeights.push(level.positions[i + 1] as number);
      }
    }
    expect(edgeHeights.length).toBeGreaterThan(0);
    for (const height of edgeHeights) expect(Math.abs(height)).toBeLessThan(1e-6);
  });

  it("hangs a wall from every level rim, so a seam cannot show what is behind it", () => {
    // `skirtDepth` was in the config from the start and was never built, which
    // left every level boundary an open edge: the level inside and the level
    // outside share a line in plan but not a grid, so their edge vertices sit at
    // different places and a sliver of nothing opens between the two surfaces.
    const bare = buildClipmap({ ...options, config: { ...DEFAULT_CLIPMAP, skirtDepth: 0 } });
    const skirted = buildClipmap(options);
    const layout = levelLayout(DEFAULT_CLIPMAP);
    let added = 0;
    for (const [index, level] of skirted.entries()) {
      const before = bare[index];
      expect(before).toBeDefined();
      const extra = (level.positions.length - (before?.positions.length ?? 0)) / 3;
      added += extra;
      if (extra === 0) continue;
      const { span } = layout[index] as { span: number };
      const half = span / 2;
      for (let i = (before?.positions.length ?? 0); i < level.positions.length; i += 3) {
        const x = level.positions[i] as number;
        const z = level.positions[i + 2] as number;
        // The wall hangs from the level's own rim, nowhere else.
        // Float32 storage, so the tolerance has to scale with the span.
        const tol = Math.max(1e-6, half * 1e-5);
        const onRim = Math.abs(Math.abs(x) - half) < tol || Math.abs(Math.abs(z) - half) < tol;
        expect(onRim).toBe(true);
      }
    }
    expect(added).toBeGreaterThan(0);
    // Four vertices a segment: two at the surface, two a skirt depth below it.
    expect(added % 4).toBe(0);
    const deepest = skirted
      .flatMap((level) => Array.from(level.positions))
      .filter((_, i) => i % 3 === 1);
    expect(Math.min(...deepest)).toBeLessThanOrEqual(-(DEFAULT_CLIPMAP.skirtDepth ?? 0) * 0.5);
  });

  it("moves with the viewer without rebuilding the world", () => {
    const a = buildClipmap({ ...options, centre: [0, 0] });
    const b = buildClipmap({ ...options, centre: [12.3, -4.1] });
    // Snapped to each level's own cell, so the counts stay stable while the
    // buffers move: that is what makes the update per-frame cheap.
    expect(clipmapStats(b).levels).toBe(clipmapStats(a).levels);
    expect(clipmapStats(b).quads).toBeGreaterThan(0);
  });

  it("carries world-metre UVs, so the grain is continuous across levels", () => {
    const levels = buildClipmap(options);
    for (const level of levels) {
      for (let i = 0; i < level.positions.length; i += 3) {
        const uvIndex = (i / 3) * 2;
        expect(level.uvs[uvIndex]).toBeCloseTo(level.positions[i] as number, 5);
        expect(level.uvs[uvIndex + 1]).toBeCloseTo(level.positions[i + 2] as number, 5);
      }
    }
  });

  it("puts a vertex every base cell at the viewer", () => {
    const levels = buildClipmap(options);
    const inner = levels[0];
    expect(inner?.cell).toBe(DEFAULT_CLIPMAP.cell);
    expect(DEFAULT_CLIPMAP.cell).toBeLessThan(DEFAULT_RIPPLES.wavelength / 3);
  });
});
