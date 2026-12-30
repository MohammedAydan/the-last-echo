import { describe, expect, it } from "vitest";
import { groundWeightValues, GROUND_WEIGHT_METRES, GROUND_WEIGHT_SIZE } from "./ground-weight.js";

const CAMP: readonly [number, number] = [-2.5, 12];
const options = { centre: CAMP, metres: GROUND_WEIGHT_METRES };

/** The shader's convention: 0 inside the disc (dust), 1 outside (sand). */
const disc = (radius: number) => (x: number, z: number): number =>
  Math.hypot(x - CAMP[0], z - CAMP[1]) < radius ? 0 : 1;

const border = (values: Uint8Array, size: number): number[] => {
  const out: number[] = [];
  for (let i = 0; i < size; i += 1) {
    out.push(values[i] as number, values[(size - 1) * size + i] as number, values[i * size] as number, values[i * size + size - 1] as number);
  }
  return out;
};

describe("the clearing's baked weight", () => {
  it("is one texel per 0.25 m at the size and box the level uses", () => {
    expect(GROUND_WEIGHT_SIZE).toBe(256);
    expect(GROUND_WEIGHT_METRES).toBe(64);
    expect(GROUND_WEIGHT_METRES / GROUND_WEIGHT_SIZE).toBe(0.25);
  });

  it("bakes a full-size map", () => {
    const values = groundWeightValues(disc(10), options);
    expect(values.length).toBe(GROUND_WEIGHT_SIZE * GROUND_WEIGHT_SIZE);
  });

  it("is 1.0 all the way round the border, which is open sand", () => {
    const values = groundWeightValues(disc(16), options);
    const edges = border(values, GROUND_WEIGHT_SIZE);
    expect(Math.min(...edges)).toBe(255);
    expect(Math.max(...edges)).toBe(255);
  });

  it("is 0 at the camp and 1 in the open, so the two ends are the two surfaces", () => {
    const values = groundWeightValues(disc(16), options);
    const centre = values[(GROUND_WEIGHT_SIZE / 2) * GROUND_WEIGHT_SIZE + GROUND_WEIGHT_SIZE / 2] as number;
    expect(centre).toBe(0);
    const corner = values[0] as number;
    expect(corner).toBe(255);
  });

  it("runs through the whole byte range across a boundary, rather than stepping", () => {
    // A four metre ramp from 0 to 1 across the middle of the box.
    const ramp = (x: number): number => Math.min(1, Math.max(0, (x - (CAMP[0] - 2)) / 4));
    const values = groundWeightValues(ramp, options);
    const row = GROUND_WEIGHT_SIZE / 2;
    const seen = new Set<number>();
    for (let i = 0; i < GROUND_WEIGHT_SIZE; i += 1) seen.add(values[row * GROUND_WEIGHT_SIZE + i] as number);
    // 4 m at 0.25 m a texel is 16 texels, so the ramp occupies every step of 16.
    expect(seen.size).toBeGreaterThan(12);
  });

  it("is the same bytes every time, so it can be baked at build time", () => {
    const a = groundWeightValues(disc(13.7), options);
    const b = groundWeightValues(disc(13.7), options);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it("clamps a field that runs outside 0 to 1 rather than wrapping it", () => {
    const wild = (): number => 2.5;
    const values = groundWeightValues(wild, options);
    expect(values[0]).toBe(255);
    const negative = (): number => -1;
    expect(groundWeightValues(negative, options)[0]).toBe(0);
  });
});
