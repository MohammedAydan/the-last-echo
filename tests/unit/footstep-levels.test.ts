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
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  const raw = join(tmpdir(), "footstep-levels.raw");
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
  it("brings every take to the same level, within 3 dB", () => {
    const over: string[] = [];
    for (const row of Object.values(FOOTSTEP_SURFACES)) {
      const definition = audioEventDefinition(row.eventId)!;
      for (const variant of definition.variants) {
        if (variant.includes("_stop_")) continue;
        const path = pathOf.get(variant);
        if (path === undefined) continue;
        const entry = registry.assets.find((asset) => asset.assetId === variant);
        const takeGain = entry?.audio?.gainDb ?? 0;
        const effective = rmsDb(path) + definition.gainDb + takeGain;
        if (Math.abs(effective - TARGET_DBFS) > TOLERANCE_DB) {
          over.push(`${variant}: ${effective.toFixed(1)} dBFS`);
        }
      }
    }
    expect(over, "takes outside the level window").toEqual([]);
  });

  it("keeps every take inside its own surface within 3 dB", () => {
    // The finding that made this per take: sand's six walk takes spanned 9 dB,
    // so a per-surface gain could only move the median and half of the surface
    // stayed loud.
    const spread: string[] = [];
    for (const row of Object.values(FOOTSTEP_SURFACES)) {
      const definition = audioEventDefinition(row.eventId)!;
      const effective = definition.variants
        .filter((variant) => !variant.includes("_stop_"))
        .map((variant) => {
          const entry = registry.assets.find((asset) => asset.assetId === variant);
          return rmsDb(pathOf.get(variant)!) + definition.gainDb + (entry?.audio?.gainDb ?? 0);
        });
      const range = Math.max(...effective) - Math.min(...effective);
      if (range > 3) spread.push(`${row.eventId}: ${range.toFixed(1)} dB`);
    }
    expect(spread, "surfaces whose takes are not level with each other").toEqual([]);
  });

  it("keeps every corrected take under the peak ceiling", () => {
    for (const row of Object.values(FOOTSTEP_SURFACES)) {
      const definition = audioEventDefinition(row.eventId)!;
      for (const variant of definition.variants) {
        const path = pathOf.get(variant);
        if (path === undefined) continue;
        // Peak of the file, measured the same way, plus the corrections applied
        // in code, must stay below 0 dBFS or the take clips on the way out.
        const raw = join(tmpdir(), "footstep-peak.raw");
        execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path, "-ac", "1", "-ar", "16000", "-f", "s16le", raw]);
        const buffer = readFileSync(raw);
        unlinkSync(raw);
        let peak = 0;
        for (let index = 0; index < buffer.length / 2; index += 1) {
          peak = Math.max(peak, Math.abs(buffer.readInt16LE(index * 2) / 32768));
        }
        const entry = registry.assets.find((asset) => asset.assetId === variant);
        const peakDb = 20 * Math.log10(peak || 1e-12) + definition.gainDb + (entry?.audio?.gainDb ?? 0);
        expect(peakDb, `${variant} peaks at ${peakDb.toFixed(1)} dBFS`).toBeLessThan(0);
      }
    }
  });
});
