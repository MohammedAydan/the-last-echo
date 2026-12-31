import { describe, expect, it } from "vitest";
import { stepPlayback, variantsForGait, RUN_NOISE } from "@echo/audio-system";
import { audioEventDefinition, type SurfaceType } from "@echo/shared-contracts";
import { REACHABLE_SURFACES } from "@echo/gameplay";

// The surfaces the game can put under a foot. Water, mud and debris have takes
// and no route, and the level correction throws for them rather than inventing
// one: a surface that arrives at runtime without a row is a bug worth hearing.
const SURFACES: readonly SurfaceType[] = REACHABLE_SURFACES;

const play = (surface: SurfaceType, noise: number, strideIndex: number) =>
  stepPlayback({
    surface,
    noise,
    position: [0, 0, 0],
    listener: [0, 1.7, 0],
    occlusion: 0,
    strideIndex,
  });

describe("footstep gait", () => {
  it("never serves a walking player a running take or a stopping scrape", () => {
    const wrong: string[] = [];
    for (const surface of SURFACES) {
      for (let stride = 0; stride < 60; stride += 1) {
        const played = play(surface, 0.35, stride);
        if (played === null) continue;
        if (played.assetId.includes("_run_") || played.assetId.includes("_stop_")) {
          wrong.push(`${surface} walk stride ${stride} got ${played.assetId}`);
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  });

  it("gives a running player a running take where the surface has one", () => {
    const sand = audioEventDefinition("audio.step.sand");
    expect(sand).toBeDefined();
    const run = variantsForGait(sand!.variants, "run");
    expect(run.length).toBeGreaterThan(0);
    expect(run.every((variant) => variant.includes("_run_"))).toBe(true);
    const played = play("sand", Math.min(1, RUN_NOISE + 0.2), 7);
    expect(played?.assetId.includes("_run_")).toBe(true);
  });

  it("leaves a pool with no gait naming whole instead of emptying it", () => {
    const untagged = ["audio.footstep.sand_cc0_v1", "audio.footstep.sand_cc0_v2"];
    expect(variantsForGait(untagged, "walk")).toEqual(untagged);
    expect(variantsForGait(untagged, "run")).toEqual(untagged);
  });
});

describe("surfaces are not aliases of each other", () => {
  it("gives every surface its own takes", () => {
    const pools = new Map<string, string>();
    for (const surface of SURFACES) {
      const definition = audioEventDefinition(`audio.step.${surface}` as never);
      if (definition === undefined) continue;
      pools.set(surface, [...definition.variants].sort().join("|"));
    }
    const bySignature = new Map<string, string[]>();
    for (const [surface, signature] of pools) {
      bySignature.set(signature, [...(bySignature.get(signature) ?? []), surface]);
    }
    const shared = [...bySignature.values()].filter((surfaces) => surfaces.length > 1);
    expect(shared, `surfaces sharing one take set: ${shared.map((s) => s.join("+")).join(", ")}`).toEqual([]);
  });
});

describe("the gait threshold matches the speeds the controller has", () => {
  it("calls a normal walk a walk and a jog a run", () => {
    // SPEEDS: stand:walk 2.6 m/s, stand:jog 4.4 m/s, and stepNoise is speed/4.4.
    const walkNoise = Math.min(1, 2.6 / 4.4);
    const jogNoise = Math.min(1, 4.4 / 4.4);
    expect(walkNoise).toBeLessThan(RUN_NOISE);
    expect(jogNoise).toBeGreaterThanOrEqual(RUN_NOISE);
  });
});
