/**
 * The table of surfaces, read against the recordings and against the selector.
 *
 * A surface's row says what its takes are (measured) and how it moves (chosen).
 * Both halves are checked here: the measured durations against the registry the
 * game actually ships, and the choice of take against the selector, so the table
 * cannot drift into describing takes that are not there or a rule that is not
 * the one the audio runtime uses.
 */
import { describe, expect, it } from "vitest";
import { RUN_NOISE, chooseFootstepTake } from "@echo/audio-system";
import { FOOTSTEP_SURFACES, REACHABLE_SURFACES, RUN_TAKE_SPEED, footstepEvent, type SurfaceType } from "@echo/gameplay";
import { audioEventDefinition } from "@echo/shared-contracts";
import { loadRegistry } from "../helpers/repo.js";

const registry = loadRegistry();
const durations = new Map(
  registry.assets
    .filter((asset) => asset.audio !== undefined)
    .map((asset) => [asset.assetId as string, asset.audio!.durationSec]),
);
const at = (x: number): readonly [number, number, number] => [x, 0, 0];

describe("the footstep surface table", () => {
  it("has a row for every surface the game can put a foot on, and no other", () => {
    expect(Object.keys(FOOTSTEP_SURFACES).sort()).toEqual([...REACHABLE_SURFACES].sort());
  });

  it("names an event the catalog can play, with takes in it", () => {
    for (const [surface, row] of Object.entries(FOOTSTEP_SURFACES)) {
      expect(row.eventId, surface).toBe(footstepEvent(surface as SurfaceType));
      const definition = audioEventDefinition(row.eventId);
      expect(definition, surface).toBeDefined();
      expect(definition!.variants.length, surface).toBeGreaterThan(0);
    }
  });

  it("describes takes that are the length it says they are", () => {
    for (const [surface, row] of Object.entries(FOOTSTEP_SURFACES)) {
      const definition = audioEventDefinition(row.eventId)!;
      const walk = definition.variants
        .filter((variant) => !variant.includes("_run_") && !variant.includes("_stop_"))
        .map((variant) => (durations.get(variant) ?? 0) * 1000)
        .sort((a, b) => a - b);
      expect(walk.length, surface).toBeGreaterThan(0);
      const median = walk[Math.floor(walk.length / 2)] as number;
      // Within 20 per cent: the row is a description of the takes, and a
      // re-recorded take should make someone look at it.
      expect(Math.abs(median - row.measured.durationMs), `${surface}: table ${row.measured.durationMs} ms, takes ${median.toFixed(0)} ms`).toBeLessThan(row.measured.durationMs * 0.2);
    }
  });

  it("switches to run takes at a speed between a walk and a jog", () => {
    expect(RUN_TAKE_SPEED).toBeCloseTo(RUN_NOISE * 4.4, 6);
    expect(RUN_TAKE_SPEED).toBeGreaterThan(2.6);
    expect(RUN_TAKE_SPEED).toBeLessThan(4.4);
  });

  it("never serves a run take to a walking player, or a walk take to a runner", () => {
    const walking = chooseFootstepTake({ surface: "sand", noise: 2.6 / 4.4, position: at(0), strideIndex: 1 })!;
    expect(walking.gait).toBe("walk");
    expect(walking.assetId).not.toContain("_run_");

    const jogging = chooseFootstepTake({ surface: "sand", noise: 4.4 / 4.4, position: at(0), strideIndex: 1 })!;
    expect(jogging.gait).toBe("run");
    expect(jogging.assetId).toContain("_run_");
  });

  it("picks the same take for the same step, wherever the frame rate went", () => {
    const first = chooseFootstepTake({ surface: "gravel", noise: 0.6, position: at(3.25), strideIndex: 12 });
    const again = chooseFootstepTake({ surface: "gravel", noise: 0.6, position: at(3.25), strideIndex: 12 });
    expect(first?.assetId).toBe(again?.assetId);
  });

  it("does not repeat one take forever as the player walks", () => {
    const picks = new Set<string>();
    for (let step = 0; step < 12; step += 1) {
      const choice = chooseFootstepTake({ surface: "gravel", noise: 0.6, position: at(step * 0.74), strideIndex: step });
      if (choice !== null) picks.add(choice.assetId);
    }
    expect(picks.size).toBeGreaterThan(2);
  });

  it("changes with where the foot lands, not only with the step count", () => {
    const here = chooseFootstepTake({ surface: "stone", noise: 0.6, position: at(0), strideIndex: 3 });
    const there = chooseFootstepTake({ surface: "stone", noise: 0.6, position: at(40), strideIndex: 3 });
    expect(here?.assetId).not.toBe(there?.assetId);
  });
});
