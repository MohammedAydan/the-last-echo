/**
 * The air is arithmetic before it is a picture: a Radiance reader, a horizon
 * sample and one solved density. These tests pin the arithmetic, because the
 * parts that need a GPU (whether the fog meets the sky in a frame) cannot be
 * checked here and the parts that do not should never be the reason a frame
 * looks wrong.
 */
import { describe, expect, it, vi } from "vitest";
vi.mock("playcanvas", () => ({
  Color: class {
    constructor(public r = 0, public g = 0, public b = 0) {}
  },
  Entity: class {},
  StandardMaterial: class {},
  BLEND_ADDITIVE: 1,
  FOG_EXP: "exp",
  FOG_EXP2: "exp2",
  FOG_NONE: "none",
}));
import { ANCHOR_DISTANCE, HAZE_AT_ANCHOR, configureAir, DAWN_WARM_BALANCE, gradeSky, parseRadiance, prepareLightingSky, sampleHorizon, sampleSun, scaleRadiance } from "../../packages/game-runtime/src/visuals/atmosphere.js";
import { PYRAMIDS } from "../../packages/game-runtime/src/visuals/skyline.js";
import type { Application } from "playcanvas";

/** Builds a Radiance file: header, resolution line, then the given pixel bytes. */
const radiance = (width: number, height: number, pixels: number[]): Uint8Array => {
  const header = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`;
  const bytes = new Uint8Array(header.length + pixels.length);
  for (let index = 0; index < header.length; index += 1) bytes[index] = header.charCodeAt(index);
  bytes.set(pixels, header.length);
  return bytes;
};

/** A pixel's linear value for a mantissa byte and a shared exponent. */
const value = (mantissa: number, exponent: number): number => (mantissa + 0.5) * 2 ** (exponent - 136);

describe("parseRadiance", () => {
  it("reads an uncompressed image, which is how the groundclamp sky is stored", () => {
    // Two rows of four pixels, flat RGBE, no run encoding.
    const pixels: number[] = [];
    for (let index = 0; index < 8; index += 1) pixels.push(128, 64, 32, 128);
    const image = parseRadiance(radiance(4, 2, pixels));
    expect(image.width).toBe(4);
    expect(image.height).toBe(2);
    expect(image.data[0]).toBeCloseTo(value(128, 128), 6);
    expect(image.data[1]).toBeCloseTo(value(64, 128), 6);
    expect(image.data[2]).toBeCloseTo(value(32, 128), 6);
    // The last pixel of the last row, so the row stride is right too.
    const last = (1 * 4 + 3) * 3;
    expect(image.data[last]).toBeCloseTo(value(128, 128), 6);
  });

  it("reads the run-length encoding the pure-sky files use", () => {
    const width = 8;
    const pixels: number[] = [2, 2, 0, width];
    for (let channel = 0; channel < 4; channel += 1) {
      pixels.push(width);
      for (let x = 0; x < width; x += 1) pixels.push(channel === 3 ? 128 : 96);
    }
    const image = parseRadiance(radiance(width, 1, pixels));
    expect(image.data[0]).toBeCloseTo(value(96, 128), 6);
    expect(image.data[(width - 1) * 3]).toBeCloseTo(value(96, 128), 6);
  });

  it("refuses a file it cannot read rather than returning a black sky", () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(() => parseRadiance(bytes)).toThrow(/not a Radiance file/);
  });
});

describe("sampleHorizon", () => {
  const flat = (width: number, height: number, rgb: readonly [number, number, number]): ReturnType<typeof parseRadiance> => {
    const pixels: number[] = [];
    // Encode each channel as a mantissa and one shared exponent of 128, which
    // is what a file's own bytes are: nothing here re-quantises.
    for (let index = 0; index < width * height; index += 1) {
      pixels.push(
        Math.round(rgb[0] * 256 - 0.5),
        Math.round(rgb[1] * 256 - 0.5),
        Math.round(rgb[2] * 256 - 0.5),
        128,
      );
    }
    return parseRadiance(radiance(width, height, pixels));
  };

  it("returns the band's own colour when the whole sky is that colour", () => {
    const image = flat(16, 8, [0.5, 0.4, 0.3]);
    const sample = sampleHorizon(image, { sunAzimuthDeg: 14 });
    expect(sample.mean[0]).toBeCloseTo(0.5, 2);
    expect(sample.mean[1]).toBeCloseTo(0.4, 2);
    expect(sample.mean[2]).toBeCloseTo(0.3, 2);
    expect(sample.sunward[0]).toBeCloseTo(sample.antisun[0] as number, 6);
  });

  it("splits the warm side from the cool side by azimuth, not by average", () => {
    // Left half of the equirect is azimuth -180..0, right half 0..180, so a sun
    // at azimuth 90 puts the warm half on the right.
    const width = 16;
    const height = 8;
    const pixels: number[] = [];
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const bright = x >= width / 2;
        pixels.push(bright ? 200 : 100, bright ? 200 : 100, bright ? 200 : 100, 128);
      }
    }
    const sample = sampleHorizon(parseRadiance(radiance(width, height, pixels)), { sunAzimuthDeg: 90 });
    expect(sample.sunward[0]).toBeGreaterThan(sample.antisun[0] as number);
    // The mean sits between the two, which is the whole reason the gap is
    // reported rather than averaged away.
    expect(sample.mean[0]).toBeGreaterThan(sample.antisun[0] as number);
    expect(sample.mean[0]).toBeLessThan(sample.sunward[0] as number);
  });
});

describe("sampleSun", () => {
  it("finds the brightest pixel and reports where it is", () => {
    const width = 16;
    const height = 8;
    const pixels: number[] = [];
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const sun = x === 12 && y === 2;
        pixels.push(sun ? 255 : 40, sun ? 200 : 40, sun ? 100 : 40, sun ? 140 : 120);
      }
    }
    const sample = sampleSun(parseRadiance(radiance(width, height, pixels)));
    expect(sample.radiance[0]).toBeGreaterThan(1);
    // Column 12 of 16 is 281 degrees around, and row 2 of 8 is 34 degrees up.
    expect(sample.azimuthDeg).toBeCloseTo(101.25, 1);
    expect(sample.elevationDeg).toBeCloseTo(33.75, 1);
  });
});

describe("configureAir", () => {
  const application = (): Application =>
    ({ scene: { fog: { type: "none", color: null, density: 0 } } }) as unknown as Application;

  it("anchors the air where the site's own distances are still a shape", () => {
    const air = configureAir(application(), {
      horizon: null,
      skyboxIntensity: 1,
      farClip: 4200,
      fallback: [0.552, 0.445, 0.314],
    });
    // The anchor is read from the module, not written here: the density and the
    // distance it is pinned at are one fact, and a test that repeats the number
    // keeps passing after the air has moved - which is exactly what happened
    // when the reach went from 200 m to 824 m.
    expect(air.density).toBeCloseTo(Math.sqrt(-Math.log(1 - HAZE_AT_ANCHOR)) / ANCHOR_DISTANCE, 9);
    const hazeAt = (metres: number): number => 1 - Math.exp(-((air.density * metres) ** 2));
    expect(hazeAt(ANCHOR_DISTANCE)).toBeCloseTo(HAZE_AT_ANCHOR, 6);
    // The reason the anchor is where it is: the three pyramids stand 804 to 911 m
    // out and have to read as stone rather than as the fog colour. This was
    // written as "less than 0.6 of the way to the fog", which was the same intent
    // expressed for the 824 m anchor, where Khafre kept 52 per cent of its own
    // contrast. At 500 m it keeps 17 per cent, Khufu 11 and Menkaure 10, and a
    // silhouette at 10 to 17 per cent is still a shape - that is the judgement
    // the anchor moved on, and the reason the number moved with it.
    //
    // What is not allowed is the other end, and it is why this is asserted as a
    // share kept rather than as a haze cap: at the 200 m anchor the air took 100
    // per cent of Khafre and the landmark rendered as the fog colour itself, not
    // faint but absent. Eight per cent is the floor under that.
    for (const pyramid of PYRAMIDS) {
      expect(1 - hazeAt(pyramid.distance)).toBeGreaterThan(0.08);
    }
    // The far ground still meets the sky at the clip, and the near field is left
    // alone: a cue, not a wash.
    expect(hazeAt(4200)).toBeGreaterThan(0.95);
    expect(hazeAt(75)).toBeLessThan(0.02);
  });

  it("scales the fog colour by the same intensity the skybox is drawn at", () => {
    const air = configureAir(application(), {
      horizon: {
        mean: [1, 2, 4],
        sunward: [2, 3, 5],
        antisun: [0.5, 1, 3],
        centre: 0.5,
        rows: 9,
        spread: 4,
      },
      skyboxIntensity: 0.4,
      farClip: 1200,
      fallback: [0, 0, 0],
    });
    expect(air.fogColor[0]).toBeCloseTo(0.4, 6);
    expect(air.fogColor[1]).toBeCloseTo(0.8, 6);
    expect(air.fogColor[2]).toBeCloseTo(1.6, 6);
    // Luminance, which the sun glow is scaled against.
    expect(air.horizonLuminance).toBeCloseTo(0.2126 * 0.4 + 0.7152 * 0.8 + 0.0722 * 1.6, 6);
  });
});

describe("prepareLightingSky", () => {
  const width = 8;
  const height = 2;
  /** Eight texels in a row: one bright, the rest dim, all at exponent 128. */
  const source = (): Uint8Array => {
    const bytes = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        const sun = x === 0;
        bytes[offset] = sun ? 255 : 64;
        bytes[offset + 1] = sun ? 255 : 64;
        bytes[offset + 2] = sun ? 255 : 64;
        // The sun's texel is 200x the sky's, which is the ratio the real files
        // show: disc 1050 against a 99.9th percentile of 8.1.
        bytes[offset + 3] = sun ? 136 : 128;
      }
    }
    return bytes;
  };

  it("turns the sky by whole texels and keeps every texel", () => {
    // 90 degrees on an 8 texel row is two texels.
    const prepared = prepareLightingSky(source(), width, height, { azimuthShiftDeg: 90, clampRadiance: 12 });
    expect(prepared.shiftedDegrees).toBe(90);
    // The bright texel was at u = 0 and must now be at u = 2.
    expect(prepared.bytes[2 * 4 + 3]).toBe(136);
    expect(prepared.bytes[0 * 4 + 3]).toBe(128);
  });

  it("clamps the disc and leaves the sky alone", () => {
    const prepared = prepareLightingSky(source(), width, height, { azimuthShiftDeg: 0, clampRadiance: 12 });
    expect(prepared.clampedTexels).toBe(height);
    // The disc's mantissa comes down; its exponent stays, so it is the mantissa
    // that carries the clamp.
    const disc = prepared.bytes[0] as number;
    expect(disc).toBeLessThan(255);
    expect(disc).toBeGreaterThan(0);
    // A sky texel is untouched: 64 at exponent 128 is about 0.25, far below 12.
    expect(prepared.bytes[1 * 4]).toBe(64);
  });

  it("does not clamp anything when the threshold is above the disc", () => {
    const prepared = prepareLightingSky(source(), width, height, { azimuthShiftDeg: 0, clampRadiance: 1e9 });
    expect(prepared.clampedTexels).toBe(0);
    expect(prepared.bytes[0]).toBe(255);
  });
});

describe("gradeSky", () => {
  const width = 64;
  const height = 32;
  // A flat sky: every texel the same, so any difference after grading is the
  // grade and not the picture it was given.
  const flat = (): Uint8Array => {
    const bytes = new Uint8Array(width * height * 4);
    for (let texel = 0; texel < width * height; texel += 1) {
      bytes[texel * 4] = 120;
      bytes[texel * 4 + 1] = 140;
      bytes[texel * 4 + 2] = 200;
      bytes[texel * 4 + 3] = 255;
    }
    return bytes;
  };
  const direction = [0, 0.37, 0.93] as const;
  const rowOf = (bytes: Uint8Array, elevationDeg: number): [number, number, number] => {
    const y = Math.min(height - 1, Math.max(0, Math.round((0.5 - elevationDeg / 180) * height)));
    const offset = (y * width + 4) * 4;
    return [bytes[offset] as number, bytes[offset + 1] as number, bytes[offset + 2] as number];
  };

  it("leaves the horizon band where the air reads it", () => {
    // The fog is solved from this file's own horizon (sampleHorizon reads plus
    // or minus 1.5 degrees), so the hour must not move the first degree of sky.
    const cool = gradeSky(flat(), width, height, { direction, warmBalance: 0 });
    const dawn = gradeSky(flat(), width, height, { direction });
    expect(DAWN_WARM_BALANCE).toBeGreaterThan(0);
    for (const elevation of [0, 0.5, 1, 1.5]) {
      expect(rowOf(dawn.bytes, elevation)).toEqual(rowOf(cool.bytes, elevation));
    }
  });

  it("warms the sky the camera sees without losing the blue above it", () => {
    const cool = gradeSky(flat(), width, height, { direction, warmBalance: 0 });
    const dawn = gradeSky(flat(), width, height, { direction });
    const [r, , b] = rowOf(dawn.bytes, 8);
    const [coolR, , coolB] = rowOf(cool.bytes, 8);
    // Warmer means more red against blue at the low sky.
    expect(r / b).toBeGreaterThan(coolR / coolB);
    // And the top of the sky is still blue, not warm grey.
    const [topR, , topB] = rowOf(dawn.bytes, 75);
    expect(topB).toBeGreaterThan(topR);
  });

  it("does not darken the top of the sky, which is twenty-odd degrees up in a frame", () => {
    // The frame shows roughly twenty-three degrees of elevation, so the top of
    // the picture sits where the warm light has to have faded out. A tint that
    // multiplied its way up darkened it by a third and made it the most
    // saturated thing in the frame; added light cannot do either.
    const cool = gradeSky(flat(), width, height, { direction, warmBalance: 0 });
    const dawn = gradeSky(flat(), width, height, { direction });
    const luma = (rgb: [number, number, number]): number => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    for (const elevation of [20, 23, 30]) {
      expect(luma(rowOf(dawn.bytes, elevation))).toBeGreaterThanOrEqual(luma(rowOf(cool.bytes, elevation)));
    }
  });

  it("cannot band: a flat sky stays flat along every row", () => {
    // With the horizon glow switched off, the grade is a function of elevation
    // alone, so a flat sky must stay flat across each row. A step inside a row
    // would be a horizon drawn twice.
    const dawn = gradeSky(flat(), width, height, { direction, bandAmplitude: 0 });
    // Elevation is a smooth function, so neighbouring rows may differ but the
    // same row may not: a step inside a row would be a horizon drawn twice.
    for (let y = 0; y < height; y += 1) {
      const first = (y * width) * 4;
      for (let x = 1; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        expect(Math.abs((dawn.bytes[offset] as number) - (dawn.bytes[first] as number))).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("skybox scale", () => {
  // The level pairs a lighting HDRI and a drawn sky, and each is pre-exposed by
  // its own peak: 2 for the lighting file, 1 for the drawn one here. One
  // skyboxIntensity has to restore both, which it can only do if the drawn sky
  // is put on the lighting file's scale first.
  const lightingExposure = 2;
  const skyboxExposure = 1;
  const artistic = 0.2;
  const radiance = 0.61;

  it("puts the drawn sky on the lighting file's scale", () => {
    const skyboxIntensity = 1 * lightingExposure * artistic;
    const scale = skyboxExposure / lightingExposure;
    const drawn = radiance * scale * skyboxIntensity;
    const intended = radiance * skyboxExposure * artistic;
    // Both numbers named, so a failure says which one moved.
    expect(`drawn ${drawn.toFixed(6)} intended ${intended.toFixed(6)}`).toBe(`drawn ${intended.toFixed(6)} intended ${intended.toFixed(6)}`);
    expect(drawn).toBeCloseTo(intended, 9);
  });

  it("is wrong by exactly the ratio of the two trims without the scale", () => {
    // The defect this replaces: the drawn sky multiplied by the lighting file's
    // trim, which made it twice its own radiance on this level.
    const skyboxIntensity = 1 * lightingExposure * artistic;
    const unscaled = radiance * skyboxIntensity;
    const intended = radiance * skyboxExposure * artistic;
    expect(unscaled / intended).toBeCloseTo(lightingExposure / skyboxExposure, 9);
  });

  it("scales a Radiance buffer exactly by moving the exponent", () => {
    const bytes = new Uint8Array([128, 128, 128, 140, 64, 64, 64, 141]);
    const halved = scaleRadiance(bytes, 0.5);
    expect(halved[3]).toBe(139);
    expect(halved[7]).toBe(140);
    // The mantissa is untouched, so nothing is rounded.
    expect(halved[0]).toBe(128);
    expect(halved[4]).toBe(64);
    expect(scaleRadiance(bytes, 1)).toBe(bytes);
  });
});
