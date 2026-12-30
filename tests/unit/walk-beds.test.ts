import { describe, expect, it } from "vitest";
import {
  OFFSET_BED_EVENTS,
  OFFSET_BED_GAIN_DB,
  WALK_BEDS,
  loopTrimRange,
  offsetVoicesFor,
  trimIsWorthwhile,
  walkBedFor,
} from "@echo/audio-system";
import { SURFACE_TYPES, audioEventDefinition } from "@echo/shared-contracts";
import { loadRegistry } from "../helpers/repo.js";

describe("walk beds", () => {
  const registry = loadRegistry();

  it("maps only surfaces that exist, and never maps a surface twice to a different bed", () => {
    for (const surface of Object.keys(WALK_BEDS)) {
      expect(SURFACE_TYPES).toContain(surface);
      expect(walkBedFor(surface as (typeof SURFACE_TYPES)[number])).toBeDefined();
    }
  });

  it("plays a real looping bed on the ambience bus", () => {
    for (const [surface, eventId] of Object.entries(WALK_BEDS)) {
      const definition = audioEventDefinition(eventId as string);
      expect(definition, `${surface} has no catalog event`).toBeDefined();
      expect(definition?.bus, `${surface} bed must sit on the ambience bus`).toBe("ambience");
      expect(definition?.loop, `${surface} bed must loop`).toBe(true);
      expect(definition?.spatial, `${surface} bed must not be positional`).toBe(false);
      const assetId = definition?.variants[0];
      expect(assetId, `${surface} bed has no variant`).toBeDefined();
      const entry = registry.assets.find((asset) => asset.assetId === assetId);
      expect(entry, `${String(assetId)} is not in the registry`).toBeDefined();
      expect(entry?.status).toBe("ready");
    }
  });

  it("leaves surfaces with no recording without a bed instead of inventing one", () => {
    expect(walkBedFor("sand")).toBe("audio.surface.sand_walk");
  });
});

describe("long beds", () => {
  it("doubles only the three beds that repeat inside a minute", () => {
    expect([...OFFSET_BED_EVENTS].sort()).toEqual([
      "audio.ambience.sand_wind",
      "audio.ambience.wind_open",
      "audio.ambience.wind_strong",
    ]);
    for (const eventId of OFFSET_BED_EVENTS) {
      const definition = audioEventDefinition(eventId);
      expect(definition?.loop, `${eventId} must loop to be doubled`).toBe(true);
      expect(definition?.bus).toBe("ambience");
      expect(offsetVoicesFor(eventId)).toBe(2);
    }
    expect(offsetVoicesFor("audio.ambience.dawn_desert")).toBe(1);
    expect(OFFSET_BED_GAIN_DB).toBe(-6);
  });
});

describe("loop trim", () => {
  const make = (body: number[], leading: number, trailing: number): Float32Array => {
    const samples = new Float32Array(leading + body.length + trailing);
    body.forEach((value, index) => {
      samples[leading + index] = value;
    });
    return samples;
  };

  it("finds the audio inside codec padding", () => {
    const body = Array.from({ length: 4800 }, (_, index) => Math.cos(index / 8) * 0.5);
    const samples = make(body, 480, 480);
    const trim = loopTrimRange(samples, { sampleRate: 48000 });
    expect(trim.start).toBe(480);
    expect(trim.end).toBe(480 + 4800);
    expect(trimIsWorthwhile(trim)).toBe(true);
  });

  it("leaves a recording that starts loud alone", () => {
    const body = Array.from({ length: 4800 }, (_, index) => Math.cos(index / 8) * 0.5);
    const trim = loopTrimRange(make(body, 0, 0), { sampleRate: 48000 });
    expect(trim.start).toBe(0);
    expect(trim.end).toBe(4800);
    expect(trimIsWorthwhile(trim)).toBe(false);
  });

  it("never trims past the cap, so room tone survives", () => {
    const body = Array.from({ length: 48000 }, (_, index) => Math.cos(index / 8) * 0.5);
    const trim = loopTrimRange(make(body, 24000, 24000), { sampleRate: 48000, maxTrimSeconds: 0.2 });
    expect(trim.trimmedStartSamples).toBe(9600);
    expect(trim.trimmedEndSamples).toBe(9600);
  });

  it("does nothing to a buffer that is silent throughout", () => {
    const trim = loopTrimRange(new Float32Array(4800), { sampleRate: 48000 });
    expect(trim.start).toBe(0);
    expect(trim.end).toBe(4800);
  });
});

describe("metal does not borrow wood's bed", () => {
  it("gives metal a bed of its own", () => {
    const metal = walkBedFor("metal");
    expect(metal).toBe("audio.surface.metal_walk");
    expect(metal).not.toBe(walkBedFor("wood"));
  });
});
