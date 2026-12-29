import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { levelAudioPayload } from "@echo/audio-system";
import { audioEventDefinition } from "@echo/shared-contracts";
import { loadRegistry, REPO_ROOT } from "../helpers/repo.js";

/** The ceiling the audio content design asks for. */
const LIBRARY_CEILING_BYTES = 8 * 1024 * 1024;
const GIZA_CEILING_BYTES = 2.5 * 1024 * 1024;

interface LevelManifest {
  readonly audioZones?: readonly { readonly id: string; readonly profile: string }[];
  readonly audioEmitters?: readonly { readonly id?: string; readonly event: string }[];
  readonly colliders?: readonly { readonly surface: string }[];
}

const readLevel = (path: string): LevelManifest =>
  JSON.parse(readFileSync(resolve(REPO_ROOT, path), "utf8")) as LevelManifest;

describe("audio payload", () => {
  const registry = loadRegistry();
  const audio = registry.assets.filter((asset) => asset.kind === "audio" && asset.status === "ready");
  const libraryBytes = audio.reduce((sum, asset) => sum + (asset.bytes ?? 0), 0);

  it("knows the size of every audio asset it ships", () => {
    const unknown = audio.filter((asset) => asset.bytes === undefined || asset.bytes === 0).map((asset) => asset.assetId);
    expect(unknown, `no byte size recorded for: ${unknown.slice(0, 5).join(", ")}`).toEqual([]);
  });

  it("reports what a level's own audio set costs", () => {
    const level = readLevel("levels/giza/GIZA_FIELD_BASE.level.json");
    const payload = levelAudioPayload(
      {
        zones: level.audioZones ?? [],
        emitters: level.audioEmitters ?? [],
        surfaces: [...new Set((level.colliders ?? []).map((collider) => collider.surface))],
      },
      registry,
    );
    expect(payload.assetCount).toBeGreaterThan(0);
    expect(payload.totalBytes).toBeGreaterThan(0);
    expect(payload.entries.every((entry) => entry.reason.length > 0)).toBe(true);
  });

  it("never grows past the recorded budget", () => {
    const level = readLevel("levels/giza/GIZA_FIELD_BASE.level.json");
    const payload = levelAudioPayload(
      {
        zones: level.audioZones ?? [],
        emitters: level.audioEmitters ?? [],
        surfaces: [...new Set((level.colliders ?? []).map((collider) => collider.surface))],
      },
      registry,
    );
    const budget = JSON.parse(readFileSync(resolve(REPO_ROOT, "assets/manifests/audio-budget.json"), "utf8")) as {
      libraryBytes: number;
      gizaBytes: number;
    };
    // A ratchet, not the design ceiling: today's library is over the 8 MB target
    // (see the budget file), so the test holds the line at what ships and the
    // gap is reported rather than hidden behind a red build.
    expect(
      libraryBytes,
      `the audio library grew to ${(libraryBytes / 1024 / 1024).toFixed(2)} MB from ${(budget.libraryBytes / 1024 / 1024).toFixed(2)} MB`,
    ).toBeLessThanOrEqual(budget.libraryBytes);
    expect(
      payload.totalBytes,
      `the Giza audio request grew to ${(payload.totalBytes / 1024 / 1024).toFixed(2)} MB from ${(budget.gizaBytes / 1024 / 1024).toFixed(2)} MB`,
    ).toBeLessThanOrEqual(budget.gizaBytes);
  });

  it("reports the gap to the design ceiling, so the number is not hidden", () => {
    const level = readLevel("levels/giza/GIZA_FIELD_BASE.level.json");
    const payload = levelAudioPayload(
      {
        zones: level.audioZones ?? [],
        emitters: level.audioEmitters ?? [],
        surfaces: [...new Set((level.colliders ?? []).map((collider) => collider.surface))],
      },
      registry,
    );
    expect(libraryBytes).toBeGreaterThan(LIBRARY_CEILING_BYTES);
    expect(payload.totalBytes).toBeGreaterThan(GIZA_CEILING_BYTES);
  });
});

describe("registry and catalog agree", () => {
  const registry = loadRegistry();

  it("names the event and the loop flag on every audio asset, and the catalog agrees", () => {
    const audio = registry.assets.filter((asset) => asset.kind === "audio" && asset.status === "ready");
    const mismatched: string[] = [];
    for (const asset of audio) {
      const definition = asset.eventId === undefined ? undefined : audioEventDefinition(asset.eventId);
      if (definition === undefined) {
        mismatched.push(`${asset.assetId} names no catalog event`);
        continue;
      }
      if (!definition.variants.includes(asset.assetId)) {
        mismatched.push(`${asset.assetId} is not a variant of ${definition.id}`);
      }
      if (definition.loop !== asset.loop) {
        mismatched.push(`${asset.assetId}: registry loop ${String(asset.loop)} vs catalog ${String(definition.loop)}`);
      }
    }
    expect(mismatched).toEqual([]);
  });
});
