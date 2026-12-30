import { describe, expect, it } from "vitest";
import { dropStage, QUALITY_PRESETS, resolveQuality } from "./quality.js";

describe("quality resolution", () => {
  it("gives a software rasteriser off, whatever was asked for", () => {
    // The captures run on swiftshader and every frame this project has judged came
    // from that path. If this test fails, every stored capture changed.
    expect(resolveQuality({ requested: "full", software: true })).toEqual(QUALITY_PRESETS.off);
    expect(resolveQuality({ requested: null, software: true })).toEqual(QUALITY_PRESETS.off);
  });

  it("resolves the three presets", () => {
    expect(resolveQuality({ requested: "full", software: false })).toEqual(QUALITY_PRESETS.full);
    expect(resolveQuality({ requested: "reduced", software: false })).toEqual(QUALITY_PRESETS.reduced);
    expect(resolveQuality({ requested: "off", software: false })).toEqual(QUALITY_PRESETS.off);
  });

  it("defaults to full on hardware and ignores an unknown value", () => {
    expect(resolveQuality({ requested: null, software: false })).toEqual(QUALITY_PRESETS.full);
    expect(resolveQuality({ requested: "ultra", software: false })).toEqual(QUALITY_PRESETS.full);
  });

  it("lets a single stage be switched off under a preset", () => {
    const stages = resolveQuality({ requested: "full", software: false, overrides: { ssao: false } });
    expect(stages).toEqual({ frame: true, ssao: false, bloom: true, taa: true, tonemap: "aces" });
  });

  it("keeps the frame when a stage is switched off under it", () => {
    // The frame carries the ACES pass. Dropping every stage must not drop it, or
    // the scene goes back to gamma-encoded linear HDR.
    const stages = resolveQuality({ requested: "full", software: false, overrides: { ssao: false, bloom: false, taa: false } });
    expect(stages.frame).toBe(true);
    expect(stages.tonemap).toBe("aces");
  });

  it("drops stages in order and stops at the frame", () => {
    let stages = QUALITY_PRESETS.full;
    const order: string[] = [];
    for (;;) {
      const next = dropStage(stages);
      if (next.dropped === null) break;
      order.push(next.dropped);
      stages = next.stages;
    }
    expect(order).toEqual(["ssao", "bloom", "taa"]);
    expect(stages).toEqual(QUALITY_PRESETS.reduced);
  });
});
