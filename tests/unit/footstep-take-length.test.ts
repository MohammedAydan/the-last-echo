/**
 * No footstep take outlasts the step it belongs to.
 *
 * The takes said sand and gravel were different surfaces while the stride said
 * they were the same, and when the stride started following the surface a
 * second problem became audible: several takes are longer than the gap between
 * plants. Rubble's 450 ms take against a 323 ms interval means the next footfall
 * starts inside the previous take's tail, and a footstep that never stops is a
 * texture, not a step.
 *
 * So the cap is derived, not typed: the longest interval a surface can have at
 * its gait, less a margin for the next attack to be heard. A take longer than
 * that fails here, which is the moment to trim it - or to admit the take is
 * wrong for the surface and record another.
 */
import { describe, expect, it } from "vitest";
import { audioEventDefinition } from "@echo/shared-contracts";
import { REACHABLE_SURFACES, STRIDE_JOG, STRIDE_WALK, strideScaleFor, type SurfaceType } from "@echo/gameplay";
import { loadRegistry } from "../helpers/repo.js";

/** The speeds the controller actually walks and jogs at. */
const SPEED = { walk: 2.6, run: 4.4 } as const;

/** Headroom between one plant and the next, so an attack is not buried. */
const MARGIN_MS = 23;

const capMs = (surface: SurfaceType, gait: "walk" | "run"): number => {
  const stride = (gait === "walk" ? STRIDE_WALK : STRIDE_JOG) * strideScaleFor(surface);
  return (stride / SPEED[gait]) * 1000 - MARGIN_MS;
};

const gaitOf = (variant: string): "walk" | "run" | "stop" =>
  variant.includes("_run_") ? "run" : variant.includes("_stop_") ? "stop" : "walk";

describe("footstep take length", () => {
  const registry = loadRegistry();
  const durations = new Map(
    registry.assets
      .filter((asset) => asset.audio !== undefined)
      .map((asset) => [asset.assetId as string, asset.audio!.durationSec]),
  );

  it("keeps every walk and run take inside the gap to the next plant", () => {
    const over: string[] = [];
    for (const surface of REACHABLE_SURFACES) {
      const definition = audioEventDefinition(`audio.step.${surface}`);
      if (definition === undefined) continue;
      for (const variant of definition.variants) {
        const gait = gaitOf(variant);
        if (gait === "stop") continue;
        const duration = durations.get(variant);
        expect(duration, `${variant} is not registered`).toBeDefined();
        const cap = capMs(surface, gait);
        if (duration !== undefined && duration * 1000 > cap + 0.5) {
          over.push(`${variant}: ${(duration * 1000).toFixed(0)} ms > ${cap.toFixed(0)} ms (${surface}, ${gait})`);
        }
      }
    }
    expect(over, "takes longer than the step they belong to").toEqual([]);
  });
});
