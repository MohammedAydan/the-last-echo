import { describe, expect, it } from "vitest";
import { OFFSET_BED_EVENTS, OFFSET_BED_GAIN_DB, WALK_BEDS, offsetVoicesFor, walkBedFor } from "@echo/audio-system";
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
    expect(walkBedFor("sand")).toBeUndefined();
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
