/**
 * A foot that lands across a boundary is heard as both surfaces.
 *
 * The ground weight is a field, so the sand-to-gravel edge is a metre wide, not
 * a line: a step taken in it is partly on each. The pair of takes is crossfaded
 * with equal power, because two footstep recordings are uncorrelated and a
 * linear crossfade of uncorrelated noise dips in the middle by 3 dB - a step
 * that gets quieter exactly where the ground is changing.
 */
import { describe, expect, it } from "vitest";
import { stepPlayback } from "@echo/audio-system";
import { FOOTSTEP_SURFACES, REACHABLE_SURFACES, SURFACES, UNWIRED_SURFACES } from "@echo/gameplay";

const base = {
  noise: 0.6,
  position: [0, 0, 0] as const,
  listener: [0, 0, 1] as const,
  occlusion: 0,
  strideIndex: 7,
};

describe("the step blend", () => {
  it("is one take when the foot is on one surface", () => {
    for (const weight of [undefined, 0, 1]) {
      const playback = stepPlayback({
        ...base,
        surface: "sand",
        ...(weight === undefined ? {} : { blend: { surface: "gravel" as const, weight } }),
      });
      expect(playback).not.toBeNull();
      expect(playback!.blend, `weight ${weight}`).toBeUndefined();
    }
  });

  it("plays the far surface when the weight is all the way over", () => {
    const all = stepPlayback({ ...base, surface: "sand", blend: { surface: "gravel", weight: 1 } });
    expect(all?.eventId).toBe("audio.step.gravel");
  });

  it("carries both takes at the halfway weight", () => {
    const half = stepPlayback({ ...base, surface: "sand", blend: { surface: "gravel", weight: 0.5 } });
    expect(half?.eventId).toBe("audio.step.sand");
    expect(half?.blend?.eventId).toBe("audio.step.gravel");
    expect(half?.blend?.assetId).not.toBe(half?.assetId);
  });

  it("crossfades the pair with equal power, not linearly", () => {
    // Each surface's own solo gain is the reference, so the share is exact
    // whatever the two takes' recorded levels are: only the weighting is under
    // test here. A linear crossfade gives shares of (1 - w) and w, which is what
    // dips 3 dB in the middle of an uncorrelated pair.
    const soloSand = stepPlayback({ ...base, surface: "sand" })!;
    const soloGravel = stepPlayback({ ...base, surface: "gravel" })!;
    for (const weight of [0.25, 0.5, 0.75]) {
      const mixed = stepPlayback({ ...base, surface: "sand", blend: { surface: "gravel", weight } })!;
      const primary = 10 ** ((mixed.gainDb - soloSand.gainDb) / 20);
      const secondary = 10 ** ((mixed.blend!.gainDb - soloGravel.gainDb) / 20);
      const theta = (weight * Math.PI) / 2;
      expect(primary, `primary share at ${weight}`).toBeCloseTo(Math.cos(theta), 3);
      expect(secondary, `secondary share at ${weight}`).toBeCloseTo(Math.sin(theta), 3);
      // Equal power: the shares sum to one in power, which a linear pair does not.
      expect(primary ** 2 + secondary ** 2, `power at ${weight}`).toBeCloseTo(1, 3);
    }
  });

  it("names every surface as reachable or deliberately unwired, with a reason", () => {
    for (const surface of SURFACES) {
      const reachable = REACHABLE_SURFACES.includes(surface);
      const reason = UNWIRED_SURFACES[surface];
      // Exactly one of the two, never both and never neither.
      expect(reachable !== (reason !== undefined), surface).toBe(true);
      if (reason !== undefined) expect(reason.length, surface).toBeGreaterThan(20);
    }
  });
});
