/**
 * What ducking does to the footstep.
 *
 * A duck that steps the bed back also steps the effects back, and the footsteps
 * live on the effects bus. So the question a duck has to answer is not only
 * "is the voice heard" but "does the step still stand out": a duck that pulled
 * the bed down 8 dB and the effects down 12 would put the bed on top of the step
 * for as long as anything was playing.
 *
 * The numbers here are the shipped ones: the step's level is the one every take
 * is brought to, the bed's is what the registry measured for the profile, and the
 * depths are the rule table's. Nothing is re-derived by ear.
 */
import { describe, expect, it } from "vitest";
import {
  BED_STEP_MARGIN_DB,
  DUCK_RULES,
  FOOTSTEP_TARGET_DBFS,
  DEFAULT_MIX_PROFILES,
  dbToGain,
  duckDepthDb,
  gainToDb,
  type DuckSource,
} from "@echo/audio-system";
import { loadRegistry } from "../helpers/repo.js";

const registry = loadRegistry();
const busGain = (bus: "ambience" | "sfx" | "voice" | "music"): number =>
  DEFAULT_MIX_PROFILES.headphones.gains.find((candidate) => candidate.bus === bus)?.gain ?? 1;

/** The level a footstep sits at, heard at the master bus. */
const stepDbfs = FOOTSTEP_TARGET_DBFS + gainToDb(busGain("sfx"));

/** The open desert's bed, as audio:refresh measured it at a walking speed. */
const desert = registry.ambienceProfiles?.desert_field;
if (desert === undefined) throw new Error("the registry has no measured level for desert_field");

/** A source playing at 0 dB on the voice bus, heard at the master. */
const voiceDbfs = 0 + gainToDb(busGain("voice"));

const states: { readonly name: string; readonly active: readonly DuckSource[] }[] = [
  { name: "nothing", active: [] },
  { name: "a voice", active: ["voice"] },
  { name: "a pickup", active: ["pickup"] },
  { name: "both", active: ["voice", "pickup"] },
];

/** What each state does to the step, the bed, and the gap between them. */
const measure = (active: readonly DuckSource[]) => {
  const depth = duckDepthDb(active);
  const step = stepDbfs + depth.sfx;
  const bed = desert.levelDb + depth.ambience;
  const voice = voiceDbfs + depth.voice;
  return { step, bed, voice, margin: step - bed, voiceOverBed: voice - bed };
};

describe("ducking does not cost the footstep", () => {
  it("keeps the bed at least six dB under a step in every duck state", () => {
    for (const state of states) {
      const measured = measure(state.active);
      expect(
        measured.margin,
        `${state.name}: step ${measured.step.toFixed(2)} against bed ${measured.bed.toFixed(2)}`,
      ).toBeGreaterThanOrEqual(BED_STEP_MARGIN_DB);
    }
  });

  it("widens the step's margin while a voice plays, because the effects duck too", () => {
    // The bed is the thing most able to bury a line, so it steps back furthest;
    // the step is on the effects bus and steps back less. The gap therefore opens
    // rather than closes - which is the number that says the duck is safe for the
    // thing the player listens to while walking.
    const quiet = measure([]);
    const voiced = measure(["voice"]);
    expect(voiced.margin).toBeGreaterThan(quiet.margin);
    expect(voiced.margin - quiet.margin).toBeCloseTo(
      Math.abs(duckDepthDb(["voice"]).ambience) - Math.abs(duckDepthDb(["voice"]).sfx),
      6,
    );
  });

  it("gives the voice eight dB over the bed it did not have before", () => {
    const quiet = measure([]);
    const voiced = measure(["voice"]);
    const gain = voiced.voiceOverBed - quiet.voiceOverBed;
    expect(gain).toBeCloseTo(Math.abs(duckDepthDb(["voice"]).ambience), 6);
    expect(gain).toBe(8);
  });

  it("measures, in dB, what each state is worth", () => {
    // The table this branch is judged on, printed so a change to any rule has to
    // come with a new one.
    const table = states.map((state) => {
      const measured = measure(state.active);
      return `${state.name}: step ${measured.step.toFixed(2)}, bed ${measured.bed.toFixed(2)}, margin ${measured.margin.toFixed(2)}`;
    });
    expect(table).toEqual([
      "nothing: step -32.42, bed -38.42, margin 6.00",
      "a voice: step -38.42, bed -46.42, margin 8.00",
      "a pickup: step -32.42, bed -42.42, margin 10.00",
      "both: step -38.42, bed -46.42, margin 8.00",
    ]);
  });

  it("has a rule for every bus it can duck, and none for the voice itself", () => {
    for (const rule of DUCK_RULES) expect(rule.depthDb).toBeLessThan(0);
    expect(duckDepthDb(["voice"]).voice).toBe(0);
    expect(dbToGain(0)).toBe(1);
  });
});
