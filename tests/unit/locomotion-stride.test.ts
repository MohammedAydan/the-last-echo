import { describe, expect, it } from "vitest";

import { SPEEDS } from "@echo/gameplay";
import { CLIP_SPEED, playbackRateFor } from "../../packages/game-runtime/src/visuals/player-rig.js";

/**
 * The feet land where the ground is.
 *
 * A clip played at its own rate under a body moving faster than the clip is a body
 * sliding on its heels. The rig plays each clip at `speed / clipSpeed`, so the
 * distance the animation covers per second has to equal the distance the controller
 * covers per second - ratio 1.0. A clamp that saturates breaks that equality, and
 * this test is what says so.
 *
 * The clip speeds are measured from `adam_clips.glb`: foot joint forward travel
 * across one cycle, doubled for the two steps in a cycle, over the clip's duration.
 */
const clipSpeedFor = (stance: "stand" | "crouch", gait: "walk" | "jog"): number =>
  stance === "crouch" ? CLIP_SPEED.crouch : gait === "walk" ? CLIP_SPEED.walk : CLIP_SPEED.jog;

const cases = [
  ["stand", "walk"],
  ["stand", "jog"],
  ["crouch", "walk"],
] as const;

describe("locomotion playback matches the ground speed", () => {
  for (const [stance, gait] of cases) {
    it(`${stance} ${gait}: one stride of clip per stride of ground`, () => {
      const speed = SPEEDS[`${stance}:${gait}`];
      const clip = clipSpeedFor(stance, gait);
      const rate = playbackRateFor(speed, stance === "crouch");
      const covered = clip * rate;
      const ratio = covered / speed;
      // 1.0 means no slide and no drag. 0.05 is the room a clamped rate needs.
      expect(Math.abs(ratio - 1)).toBeLessThan(0.05);
    });
  }

  it("says so when the clamp saturates instead of pretending the match holds", () => {
    // A speed far above the clip's: the rate is capped, and the ratio is not 1.
    const rate = playbackRateFor(10, false);
    expect(rate).toBe(1.6);
    expect(Math.abs((CLIP_SPEED.jog * rate) / 10 - 1)).toBeGreaterThan(0.05);
  });

  it("never returns a rate outside the clamp", () => {
    for (const speed of [0, 0.2, 1, 3, 8]) {
      for (const crouch of [false, true]) {
        const rate = playbackRateFor(speed, crouch);
        expect(rate).toBeGreaterThanOrEqual(0.8);
        expect(rate).toBeLessThanOrEqual(1.6);
      }
    }
  });
});
