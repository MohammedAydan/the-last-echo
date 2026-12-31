/**
 * The surfaces are heard at one level.
 *
 * The takes were recorded by different hands: measured, their RMS spans 13.3 dB,
 * wood at -16.8 dBFS against gravel at -28.1. A player crossing from one surface
 * to another should hear a change of material, not a change of volume, so each
 * surface carries a level correction and this measures the shipped files to
 * check the correction does what it claims.
 *
 * The files are decoded here rather than trusted from a table, because the table
 * is the thing under test.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, unlinkSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FOOTSTEP_SURFACES, type FootstepSurfaceName } from "@echo/shared-contracts";
import { audioEventDefinition } from "@echo/shared-contracts";
import { loadRegistry, REPO_ROOT } from "../helpers/repo.js";
import { resolve } from "node:path";

const TARGET_DBFS = -31.5;
const TOLERANCE_DB = 3;

/** Median that averages the two middles, so an even count does not pick a side. */
const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2
    : (sorted[middle] as number);
};

/** RMS of a take, measured by decoding it to raw PCM and squaring. */
const rmsDb = (path: string): number => {
  const raw = "/tmp/footstep-levels.raw";
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path, "-ac", "1", "-ar", "16000", "-f", "s16le", raw]);
  const buffer = readFileSync(raw);
  unlinkSync(raw);
  let sum = 0;
  const count = buffer.length / 2;
  for (let index = 0; index < count; index += 1) {
    const sample = buffer.readInt16LE(index * 2) / 32768;
    sum += sample * sample;
  }
  return 20 * Math.log10(Math.sqrt(sum / count) || 1e-12);
};

const registry = loadRegistry();
const pathOf = new Map(
  registry.assets
    .filter((asset) => asset.runtimePath !== undefined)
    .map((asset) => [asset.assetId as string, resolve(REPO_ROOT, asset.runtimePath as string)]),
);

describe("footstep levels across surfaces", () => {
  it("brings every surface to the same level, within 3 dB", () => {
    const levels: string[] = [];
    for (const [surface, row] of Object.entries(FOOTSTEP_SURFACES) as [FootstepSurfaceName, (typeof FOOTSTEP_SURFACES)[FootstepSurfaceName]][]) {
      const definition = audioEventDefinition(row.eventId)!;
      const walk = definition.variants.filter((variant) => !variant.includes("_run_") && !variant.includes("_stop_"));
      const measured = walk.map((variant) => rmsDb(pathOf.get(variant)!));
      const effective = median(measured) + definition.gainDb + row.levelDb;
      levels.push(`${surface}: ${effective.toFixed(1)} dBFS`);
      expect(Math.abs(effective - TARGET_DBFS), `${surface} at ${effective.toFixed(1)} dBFS`).toBeLessThan(TOLERANCE_DB);
    }
    expect(levels.length).toBe(6);
  });

  it("keeps every corrected take under the peak ceiling", () => {
    for (const row of Object.values(FOOTSTEP_SURFACES)) {
      const definition = audioEventDefinition(row.eventId)!;
      for (const variant of definition.variants) {
        const path = pathOf.get(variant);
        if (path === undefined) continue;
        // Peak of the file, measured the same way, plus the corrections applied
        // in code, must stay below 0 dBFS or the take clips on the way out.
        const raw = "/tmp/footstep-peak.raw";
        execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path, "-ac", "1", "-ar", "16000", "-f", "s16le", raw]);
        const buffer = readFileSync(raw);
        unlinkSync(raw);
        let peak = 0;
        for (let index = 0; index < buffer.length / 2; index += 1) {
          peak = Math.max(peak, Math.abs(buffer.readInt16LE(index * 2) / 32768));
        }
        const peakDb = 20 * Math.log10(peak || 1e-12) + definition.gainDb + row.levelDb;
        expect(peakDb, `${variant} peaks at ${peakDb.toFixed(1)} dBFS`).toBeLessThan(0);
      }
    }
  });
});
