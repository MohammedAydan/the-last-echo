import { describe, expect, it } from "vitest";
import { groundWeightPixels, groundWeightValues, GROUND_WEIGHT_METRES, GROUND_WEIGHT_SIZE } from "./ground-weight.js";
import {
  GROUND_WEIGHT_BOX_METRES,
  groundWeightBorder,
  groundWeightBorderIsSand,
  groundWeightOffset,
  groundWeightTiling,
  groundWeightVerdict,
} from "./materials.js";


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

const toMap = (x: number, z: number, box: number = GROUND_WEIGHT_BOX_METRES): readonly [number, number] => {
  const tiling = groundWeightTiling(box);
  const offset = groundWeightOffset(CAMP, box);
  return [x * tiling + offset[0], z * tiling + offset[1]];
};

describe("a world position maps into the weight box", () => {
  it("puts the camp centre at the middle of the map", () => {
    const [u, v] = toMap(CAMP[0], CAMP[1]);
    expect(u).toBeCloseTo(0.5, 10);
    expect(v).toBeCloseTo(0.5, 10);
  });

  it("puts the box edge at the edge of the map", () => {
    const half = GROUND_WEIGHT_BOX_METRES / 2;
    const [u] = toMap(CAMP[0] + half, CAMP[1]);
    const [, v] = toMap(CAMP[0], CAMP[1] + half);
    expect(u).toBeCloseTo(1, 10);
    expect(v).toBeCloseTo(1, 10);
    const [u0] = toMap(CAMP[0] - half, CAMP[1]);
    expect(u0).toBeCloseTo(0, 10);
  });

  it("does not depend on the mesh, only on the position", () => {
    // The same world point maps the same way however far the camera is and whatever
    // the cell size is, which is the property the per-vertex weight did not have.
    const a = toMap(6.25, 20.5);
    const b = toMap(6.25, 20.5);
    expect(a).toEqual(b);
    // 32 m is half the box: one metre of world is 1/64 of the map at every scale.
    const [u1] = toMap(CAMP[0] + 1, CAMP[1]);
    const [u2] = toMap(CAMP[0] + 2, CAMP[1]);
    expect(u2 - u1).toBeCloseTo(1 / GROUND_WEIGHT_BOX_METRES, 10);
  });
});

describe("a baked weight map has to hold sand at its border", () => {
  // Outside the box the ground is open sand, and the map is sampled clamp-to-edge,
  // so the border is what the ground shows from the edge of the box to the horizon.
  // A dark border is a ring around the camp that looks like a lighting bug and is
  // invisible in any frame taken inside the box.
  const field = (inside: (x: number, z: number) => number) => (u: number, v: number): number =>
    inside(u * GROUND_WEIGHT_BOX_METRES, v * GROUND_WEIGHT_BOX_METRES);

  it("accepts a bake whose edge is open sand", () => {
    const bake = field((x, z) => {
      const distance = Math.hypot(x - 32, z - 32);
      return distance < 20 ? 0 : distance > 26 ? 1 : (distance - 20) / 6;
    });
    expect(groundWeightBorderIsSand(bake)).toBe(true);
  });

  it("refuses a bake whose edge is still dust", () => {
    const bake = field((x, z) => {
      const distance = Math.hypot(x - 32, z - 32);
      return distance < 40 ? 0 : 1;
    });
    expect(groundWeightBorderIsSand(bake)).toBe(false);
    const border = groundWeightBorder(bake);
    expect(border.min).toBe(0);
  });
});

describe("a wrong-direction bake is named, not just failed", () => {
  // The field returns 1 at the camp centre and 0 outside; the shader's weight is the
  // other way round. So the commonest mistake is a bake in the wrong direction, and
  // reporting it as "the border is not sand" sends the next person to debug a bake
  // that is fine. One minus sign at the call site is the whole fix.
  const box = (inside: (x: number, z: number) => number) => (u: number, v: number): number =>
    inside(u * GROUND_WEIGHT_BOX_METRES, v * GROUND_WEIGHT_BOX_METRES);
  const clearing = (x: number, z: number): number => {
    const distance = Math.hypot(x - 32, z - 32);
    return 1 - Math.min(1, Math.max(0, (distance - 12) / 8));
  };

  it("says inverted when the field is baked without the one minus", () => {
    expect(groundWeightVerdict(box(clearing))).toBe("inverted");
  });

  it("says ok when it is baked as one minus the field", () => {
    expect(groundWeightVerdict(box((x, z) => 1 - clearing(x, z)))).toBe("ok");
  });

  it("says the border is not sand when the field is neither", () => {
    expect(groundWeightVerdict(() => 0.5)).toBe("border-not-sand");
  });
});

describe("the apron channel", () => {
  const options = { centre: CAMP, metres: GROUND_WEIGHT_METRES };
  const flat = (): number => 1;
  const gravelAt = (x: number): number => (x > CAMP[0] ? 1 : 0);

  it("is sand everywhere when no apron is given", () => {
    const pixels = groundWeightPixels(flat, options);
    for (let i = 0; i < pixels.length; i += 4) expect(pixels[i + 1]).toBe(255);
  });

  it("runs the same way round as the clearing: 1 is the material's own map", () => {
    const pixels = groundWeightPixels(flat, options, gravelAt);
    const size = GROUND_WEIGHT_SIZE;
    const at = (x: number, z: number): number => {
      const i = Math.round(((x - (CAMP[0] - GROUND_WEIGHT_METRES / 2)) / GROUND_WEIGHT_METRES) * size);
      const j = Math.round(((z - (CAMP[1] - GROUND_WEIGHT_METRES / 2)) / GROUND_WEIGHT_METRES) * size);
      return pixels[(j * size + i) * 4 + 1] as number;
    };
    // Gravel is 0, sand is 255, which is what the shader's mix expects.
    expect(at(CAMP[0] + 10, CAMP[1])).toBe(0);
    expect(at(CAMP[0] - 10, CAMP[1])).toBe(255);
  });

  it("leaves the clearing where it was", () => {
    const before = groundWeightValues(flat, options);
    const pixels = groundWeightPixels(flat, options, gravelAt);
    for (let i = 0; i < before.length; i += 1) {
      expect(pixels[i * 4]).toBe(before[i]);
      expect(pixels[i * 4 + 3]).toBe(before[i]);
    }
  });
});

describe("the weight map must not be mipmapped", () => {
  /**
   * The 1x1 mip of this map is the average weight of the whole box, and the
   * sampler reaches it wherever the uv derivative is large - which is every
   * distant ground pixel at a grazing angle, clamp-to-edge or not. So the average
   * is not a curiosity: it is the value the far ground reads.
   */
  it("has a whole-box average well below sand, which is what a distant pixel would read", () => {
    const values = groundWeightValues(disc(16), options);
    let sum = 0;
    for (const value of values) sum += value / 255;
    const mean = sum / values.length;
    // A 16 m disc inside a 64 m box is pi * 256 / 4096 of it: about 0.196 of dust.
    expect(mean).toBeGreaterThan(0.75);
    expect(mean).toBeLessThan(0.85);
  });

  it("keeps the border at sand, so the average and the border disagree by design", () => {
    const values = groundWeightValues(disc(16), options);
    const edges = border(values, GROUND_WEIGHT_SIZE);
    expect(Math.min(...edges)).toBe(255);
    // The two answers a naive sampler can give for the same distant point differ
    // by a fifth of the map, and only one of them is the field's answer.
    const mean = [...values].reduce((total, value) => total + value / 255, 0) / values.length;
    expect(1 - mean).toBeGreaterThan(0.15);
  });
});
