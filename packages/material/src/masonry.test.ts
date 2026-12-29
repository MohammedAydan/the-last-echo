import { describe, expect, it } from "vitest";
import {
  blockSeed,
  BURIED_JUNCTION,
  checkTexelDensity,
  hashSeed,
  junctionShade,
  MASONRY_TEXTURES,
  MASONRY_TEXTURE_BYTES,
  samplingRatio,
  SCREEN_PIXEL_MILLIMETRES_AT_1M,
  screenMillimetresPerPixel,
  STONE_TEXTURE_CEILING,
  STONE_VARIANTS,
  TEXEL_BUDGET_MILLIMETRES,
  texelMillimetresPerPixel,
  unitFrom,
  uvBreakFor,
  variantFor,
  WEATHERING,
  weatheringFor,
} from "./index.js";

describe("the stone textures tile, which an atlas could not", () => {
  it("gives every texture its own whole UV space and its own mip chain", () => {
    for (const texture of MASONRY_TEXTURES) {
      // A tiling UV is authored in metres. Inside an atlas sub-rect that repeats
      // across the sheet and bleeds into the neighbour at every tile boundary.
      expect(texture.tilingMetres).toBeGreaterThan(0);
      expect(texture.bytesWithMips).toBe(Math.round(texture.pixels * texture.pixels * 4 * (4 / 3)));
    }
  });

  it("points every variant at a texture that exists", () => {
    const ids = new Set(MASONRY_TEXTURES.map((texture) => texture.id));
    for (const variant of STONE_VARIANTS) expect(ids.has(variant.texture)).toBe(true);
  });

  it("keeps every stone at or under 2K", () => {
    for (const texture of MASONRY_TEXTURES) expect(texture.pixels).toBeLessThanOrEqual(STONE_TEXTURE_CEILING);
  });

  it("costs two batches, not six, and states the bytes", () => {
    expect(new Set(STONE_VARIANTS.map((variant) => variant.texture)).size).toBe(2);
    // 1024 and 512 tiles, albedo and normal: 5.33 + 1.33 = 6.67 MB a map.
    expect(MASONRY_TEXTURE_BYTES).toBe(13_981_012);
    expect(MASONRY_TEXTURE_BYTES / 1024 / 1024).toBeLessThan(14);
  });

  it("shares the variants out so one in twelve is chert-banded", () => {
    const total = STONE_VARIANTS.reduce((sum, variant) => sum + variant.share, 0);
    expect(total).toBeCloseTo(1, 5);
    const chert = STONE_VARIANTS.find((variant) => variant.id === "limestone-chert-banded");
    expect(chert?.share).toBeCloseTo(0.08, 5);
  });

  it("picks a variant from a unit without a random generator", () => {
    expect(variantFor(STONE_VARIANTS, 0).id).toBe("limestone-ashlar-fine");
    expect(variantFor(STONE_VARIANTS, 0.999).id).toBe("limestone-chert-banded");
    const counts = new Map<string, number>();
    for (let index = 0; index < 5000; index += 1) {
      const id = variantFor(STONE_VARIANTS, unitFrom(hashSeed("pick"), index)).id;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    for (const variant of STONE_VARIANTS) {
      const share = (counts.get(variant.id) ?? 0) / 5000;
      expect(Math.abs(share - variant.share)).toBeLessThan(0.03);
    }
  });
});

describe("UV break-up carries the repetition", () => {
  it("never gives two neighbouring blocks the same offset and rotation", () => {
    const breaks = Array.from({ length: 200 }, (_, index) => uvBreakFor(blockSeed("giza", "casing", index)));
    const keys = new Set(breaks.map((b) => `${b.offsetU.toFixed(3)}/${b.offsetV.toFixed(3)}/${b.rotation}`));
    expect(keys.size).toBeGreaterThan(190);
  });

  it("turns a quarter at a time so the bedding stays horizontal", () => {
    for (let index = 0; index < 200; index += 1) {
      expect([0, 90, 180, 270]).toContain(uvBreakFor(blockSeed("giza", "casing", index)).rotation);
    }
  });
});

describe("seeded weathering", () => {
  const variant = STONE_VARIANTS[0]!;

  it("gives the same block the same weathering every run", () => {
    const a = weatheringFor(blockSeed("giza", "casing-n", 7), variant);
    const b = weatheringFor(blockSeed("giza", "casing-n", 7), variant);
    expect(a).toEqual(b);
  });

  it("gives different blocks different weathering", () => {
    const a = weatheringFor(blockSeed("giza", "casing-n", 7), variant);
    const b = weatheringFor(blockSeed("giza", "casing-n", 8), variant);
    expect(a.displacement).not.toBe(b.displacement);
    expect(a.tint).not.toEqual(b.tint);
  });

  it("keeps displacement inside the 2 to 6 cm the brief asks for", () => {
    for (let index = 0; index < 500; index += 1) {
      const weathering = weatheringFor(blockSeed("giza", "ashlar", index), variant);
      expect(weathering.displacement).toBeGreaterThanOrEqual(WEATHERING.displacement.min);
      expect(weathering.displacement).toBeLessThanOrEqual(WEATHERING.displacement.max);
    }
  });

  it("erodes a base, wears an arris and chips a minority of blocks", () => {
    const all = Array.from({ length: 500 }, (_, index) => weatheringFor(blockSeed("giza", "ashlar", index), variant));
    expect(Math.min(...all.map((w) => w.saltHeight))).toBeGreaterThanOrEqual(WEATHERING.salt.minHeight);
    expect(Math.max(...all.map((w) => w.saltHeight))).toBeLessThanOrEqual(WEATHERING.salt.maxHeight);
    expect(Math.min(...all.map((w) => w.arrisWidth))).toBeGreaterThanOrEqual(WEATHERING.arris.minWidth);
    const chipped = all.filter((w) => w.chipped).length / all.length;
    expect(chipped).toBeGreaterThan(WEATHERING.chip.share - 0.06);
    expect(chipped).toBeLessThan(WEATHERING.chip.share + 0.06);
  });

  it("keeps a per-instance tint inside the variant's jitter", () => {
    for (let index = 0; index < 200; index += 1) {
      const { tint } = weatheringFor(blockSeed("giza", "ashlar", index), variant);
      for (const channel of [tint.r, tint.g, tint.b]) {
        expect(channel).toBeGreaterThanOrEqual(1 - variant.tintJitter);
        expect(channel).toBeLessThanOrEqual(1 + variant.tintJitter);
      }
    }
  });

  it("spreads its units evenly enough to seed from", () => {
    const values = Array.from({ length: 2000 }, (_, index) => unitFrom(hashSeed("seed"), index));
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    expect(mean).toBeGreaterThan(0.45);
    expect(mean).toBeLessThan(0.55);
    expect(new Set(values).size).toBeGreaterThan(1900);
  });
});

describe("the buried junction", () => {
  const seed = blockSeed("giza", "casing-n", 3);

  it("is sand at the line and stone above the fade", () => {
    expect(junctionShade(0, 0, seed)).toBe(0);
    expect(junctionShade(BURIED_JUNCTION.fade.max + 0.1, 0, seed)).toBe(1);
  });

  it("moves the line with the sampled ground, not the block's origin", () => {
    const onHighGround = junctionShade(0.1, 0.25, seed);
    const onLowGround = junctionShade(0.6, -0.2, seed);
    expect(onHighGround).toBe(0);
    expect(onLowGround).toBe(1);
  });

  it("rises smoothly between the two", () => {
    const samples = Array.from({ length: 12 }, (_, index) => junctionShade(index * 0.05, 0, seed));
    for (let index = 1; index < samples.length; index += 1) {
      expect(samples[index]!).toBeGreaterThanOrEqual(samples[index - 1]!);
    }
  });

  it("gives each block its own line", () => {
    const lines = new Set(Array.from({ length: 40 }, (_, index) => junctionShade(0.02, 0, blockSeed("giza", "ashlar", index))));
    expect(lines.size).toBeGreaterThan(1);
  });
});

describe("the texel budget", () => {
  it("is the 1080p-at-60-degrees measurement", () => {
    expect(SCREEN_PIXEL_MILLIMETRES_AT_1M).toBeCloseTo(1.069, 3);
    expect(TEXEL_BUDGET_MILLIMETRES).toBe(SCREEN_PIXEL_MILLIMETRES_AT_1M);
    expect(screenMillimetresPerPixel(2)).toBeCloseTo(2.138, 2);
  });

  it("fails the two materials that were measured failing", () => {
    const sandstone = checkTexelDensity("mat.stone.sandstone_08", 3.0, 2048);
    expect(sandstone.ok).toBe(false);
    expect(sandstone.millimetresPerPixel).toBeCloseTo(1.46, 2);
    const dryGround = checkTexelDensity("mat.ground.dry_01", 4.0, 2048);
    expect(dryGround.ok).toBe(false);
    expect(dryGround.millimetresPerPixel).toBeCloseTo(1.95, 2);
  });

  it("passes them at half the tiling, without a bigger texture", () => {
    expect(checkTexelDensity("mat.stone.sandstone_08", 1.5, 2048).millimetresPerPixel).toBeCloseTo(0.73, 2);
    expect(checkTexelDensity("mat.stone.sandstone_08", 1.5, 2048).ok).toBe(true);
    expect(checkTexelDensity("mat.ground.dry_01", 2.0, 2048).millimetresPerPixel).toBeCloseTo(0.98, 2);
    expect(checkTexelDensity("mat.ground.dry_01", 2.0, 2048).ok).toBe(true);
  });

  it("says what tiling would pass when a material fails", () => {
    expect(checkTexelDensity("mat.stone.too_coarse", 3.0, 2048).message).toMatch(/tile at 2\.19 m instead, not at a larger texture/);
  });

  it("names the 2K ceiling when a texture is over it, even if its texel would pass", () => {
    const verdict = checkTexelDensity("mat.stone.four_k", 4.0, 4096);
    expect(verdict.ok).toBe(false);
    expect(verdict.message).toMatch(/over the 2048 ceiling/);
  });

  it("answers whether a block is under-sampled at the distance a player stands", () => {
    // 1024 px over a 1.2 m block face is 1.17 mm per pixel.
    const texel = texelMillimetresPerPixel(1.2, 1024);
    expect(texel).toBeCloseTo(1.17, 2);
    // At two metres a screen pixel covers 2.14 mm, so the texture is finer than
    // the screen: no under-sampling, and the extra detail is simply not shown.
    expect(samplingRatio(texel, 2)).toBeLessThan(1);
    expect(samplingRatio(texel, 1)).toBeCloseTo(1.1, 1);
  });
});
