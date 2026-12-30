import { describe, expect, it } from "vitest";
import { OCCLUSION_CUTOFF_HZ, OCCLUSION_FLOOR_GAIN, occlusionAmount, occlusionCutoffHz, occlusionGain } from "@echo/audio-system";

describe("occlusion is a chosen muffling, not a measured wall", () => {
  it("keeps the chosen numbers where the comment says they are", () => {
    // These are decisions, and this test exists so a decision cannot drift into
    // looking like a measurement. The measured part is the effect, recorded in
    // the comment: at 850 Hz a stone step keeps half its energy and loses 83% of
    // its energy above 1 kHz.
    expect(OCCLUSION_CUTOFF_HZ).toBe(850);
    expect(OCCLUSION_FLOOR_GAIN).toBe(0.42);
  });

  it("puts one wall where the comment now says it is: 0.565 and 920 Hz", () => {
    // The old comment claimed one wall was 0.42 and ~880 Hz. Through these
    // formulas one wall is 0.565 and 920 Hz; 0.42 and 850 are the limits at full
    // occlusion, which occlusionAmount caps at 0.95.
    const one = occlusionAmount(1);
    expect(occlusionGain(one)).toBeCloseTo(0.565, 3);
    expect(Math.round(occlusionCutoffHz(one))).toBe(920);
  });

  it("never silences a sound behind walls", () => {
    expect(occlusionGain(occlusionAmount(6))).toBeGreaterThan(0.44);
    expect(occlusionCutoffHz(occlusionAmount(6))).toBeGreaterThan(850);
  });
});
