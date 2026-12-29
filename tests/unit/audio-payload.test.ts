import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { levelAudioPayload } from "@echo/audio-system";
import { audioEventDefinition } from "@echo/shared-contracts";
import { loadRegistry, REPO_ROOT } from "../helpers/repo.js";

/** The ceilings the audio content design asks for. */
const LIBRARY_CEILING_BYTES = 8 * 1024 * 1024;
const GIZA_CEILING_BYTES = 2.5 * 1024 * 1024;

interface LevelManifest {
  readonly audioZones?: readonly { readonly id: string; readonly profile: string }[];
  readonly audioEmitters?: readonly { readonly id?: string; readonly event: string }[];
  readonly colliders?: readonly { readonly surface: string }[];
}

interface Budget {
  readonly shippedBytes: number;
  readonly libraryBytes: number;
  readonly gizaBytes: number;
}

const readLevel = (path: string): LevelManifest =>
  JSON.parse(readFileSync(resolve(REPO_ROOT, path), "utf8")) as LevelManifest;

const gizaPayload = (registry: { assets: readonly { assetId: string; bytes?: number }[] }) => {
  const level = readLevel("levels/giza/GIZA_FIELD_BASE.level.json");
  return levelAudioPayload(
    {
      zones: level.audioZones ?? [],
      emitters: level.audioEmitters ?? [],
      surfaces: [...new Set((level.colliders ?? []).map((collider) => collider.surface))],
    },
    registry,
  );
};

describe("audio payload", () => {
  const registry = loadRegistry();
  const budget = JSON.parse(readFileSync(resolve(REPO_ROOT, "assets/manifests/audio-budget.json"), "utf8")) as Budget;
  const audio = registry.assets.filter((asset) => asset.kind === "audio" && asset.status === "ready");
  const shippedBytes = audio.reduce((sum, asset) => sum + (asset.audio?.bytes ?? asset.bytes ?? 0), 0);
  const withBytes = {
    assets: registry.assets.map((asset) => ({ assetId: asset.assetId, bytes: asset.audio?.bytes ?? asset.bytes ?? 0 })),
  };

  it("knows the size of every audio asset it ships", () => {
    const unknown = audio
      .filter((asset) => (asset.audio?.bytes ?? asset.bytes ?? 0) === 0)
      .map((asset) => asset.assetId);
    expect(unknown, `no byte size recorded for: ${unknown.slice(0, 5).join(", ")}`).toEqual([]);
  });

  it("reports what a level's own audio set costs, with a reason for each asset", () => {
    const payload = gizaPayload(withBytes);
    expect(payload.assetCount).toBeGreaterThan(0);
    expect(payload.totalBytes).toBeGreaterThan(0);
    expect(payload.entries.every((entry) => entry.reason.length > 0)).toBe(true);
  });

  it("never grows past the recorded budget", () => {
    expect(
      shippedBytes,
      `shipped audio grew to ${(shippedBytes / 1024 / 1024).toFixed(2)} MB from ${(budget.shippedBytes / 1024 / 1024).toFixed(2)} MB`,
    ).toBeLessThanOrEqual(budget.shippedBytes);
    expect(
      gizaPayload(registry).totalBytes,
      `the Giza request grew past ${(budget.gizaBytes / 1024 / 1024).toFixed(2)} MB`,
    ).toBeLessThanOrEqual(budget.gizaBytes);
  });

  it("holds the design ceilings, measured rather than assumed", () => {
    // The cuts that closed these were measured before they were taken: the long
    // loops re-edited shorter, one-shots at 32 kbps, beds left at 64 kbps, and the
    // field level on a profile without its heaviest bed.
    const library = gizaPayload(registry);
    expect(library.totalBytes).toBeGreaterThan(0);
    expect(
      budget.libraryBytes,
      `the reachable library is ${(budget.libraryBytes / 1024 / 1024).toFixed(2)} MB against a ${(LIBRARY_CEILING_BYTES / 1024 / 1024).toFixed(1)} MB ceiling`,
    ).toBeLessThanOrEqual(LIBRARY_CEILING_BYTES);
    expect(
      budget.gizaBytes,
      `the Giza request is ${(budget.gizaBytes / 1024 / 1024).toFixed(2)} MB against a ${(GIZA_CEILING_BYTES / 1024 / 1024).toFixed(1)} MB ceiling`,
    ).toBeLessThanOrEqual(GIZA_CEILING_BYTES);
  });
});

describe("registry and catalog agree", () => {
  const registry = loadRegistry();

  it("names the event and the loop flag on every audio asset, and the catalog agrees", () => {
    const audio = registry.assets.filter((asset) => asset.kind === "audio" && asset.status === "ready");
    const mismatched: string[] = [];
    for (const asset of audio) {
        const meta = (asset as { audio?: { eventId?: string; loop?: boolean }; eventId?: string; loop?: boolean }).audio ?? asset;
      const eventId = meta.eventId;
      const loop = meta.loop;
      const definition = eventId === undefined || eventId === "" ? undefined : audioEventDefinition(eventId);
      if (definition === undefined) {
        mismatched.push(`${asset.assetId} names no catalog event`);
        continue;
      }
      if (!definition.variants.includes(asset.assetId)) mismatched.push(`${asset.assetId} is not a variant of ${definition.id}`);
      if (definition.loop !== loop) {
        mismatched.push(`${asset.assetId}: registry loop ${String(loop)} vs catalog ${String(definition.loop)}`);
      }
    }
    expect(mismatched).toEqual([]);
  });
});
