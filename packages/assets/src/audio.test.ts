import { describe, expect, it } from "vitest";
import { AUDIO_EVENTS, type AssetRegistry } from "@echo/shared-contracts";
import { checkAudioRegistry } from "./audio.js";
import registryData from "../../../assets/manifests/asset-registry.json" with { type: "json" };

const registry = registryData as unknown as AssetRegistry;
const clone = (): AssetRegistry => JSON.parse(JSON.stringify(registry)) as AssetRegistry;
const firstAudio = (data: AssetRegistry) => data.assets.find((entry) => entry.kind === "audio")!;

describe("checkAudioRegistry", () => {
  it("passes on the shipped registry", () => {
    expect(checkAudioRegistry(registry)).toEqual([]);
  });

  it("binds every file to an event that actually plays it", () => {
    // A registry row carries one eventId, so the rule is membership: the id it
    // names must be an event whose variants include this file. Two samples are
    // deliberately shared by the wood and metal footstep events, and the row
    // names the first; that sharing is pinned below so it stays a decision.
    const played = new Map<string, Set<string>>();
    for (const event of AUDIO_EVENTS) {
      for (const variant of event.variants) {
        const id = variant as string;
        const set = played.get(id) ?? new Set<string>();
        set.add(event.id as string);
        played.set(id, set);
      }
    }
    for (const entry of registry.assets) {
      if (entry.kind !== "audio") continue;
      const events = played.get(entry.assetId);
      if (events === undefined) {
        expect(entry.audio?.eventId ?? null, entry.assetId).toBeNull();
        continue;
      }
      expect(events.has(entry.audio?.eventId ?? ""), `${entry.assetId} -> ${entry.audio?.eventId}`).toBe(true);
    }
  });

  it("knows exactly which samples two events share", () => {
    const seen = new Map<string, string[]>();
    for (const event of AUDIO_EVENTS) {
      for (const variant of event.variants) {
        const id = variant as string;
        seen.set(id, [...(seen.get(id) ?? []), event.id as string]);
      }
    }
    const shared = [...seen.entries()].filter(([, ids]) => ids.length > 1).map(([id, ids]) => `${id}: ${ids.join(" + ")}`).sort();
    // Wood and metal used to share these two takes, which made metal a surface
    // with wood's sound. No event shares a sample with another any more, and
    // this is the assertion that notices if one starts to.
    expect(shared).toEqual([]);
  });

  it("carries a byte count, so the ceiling is a number and not a wish", () => {
    const audio = registry.assets.filter((entry) => entry.kind === "audio");
    expect(audio.length).toBeGreaterThan(0);
    for (const entry of audio) {
      expect(entry.audio?.bytes ?? 0, entry.assetId).toBeGreaterThan(0);
      expect(entry.audio?.durationSec ?? 0, entry.assetId).toBeGreaterThan(0);
    }
  });

  // The rule, proved on doctored data: each fault below is the one a person
  // would actually introduce, and each has to be caught by the check itself.
  it("catches an audio row with no measured metadata", () => {
    const data = clone();
    delete (firstAudio(data) as { audio?: unknown }).audio;
    expect(checkAudioRegistry(data).map((problem) => problem.problem)).toContain("audio asset has no measured metadata");
  });

  it("catches a codec that is not opus", () => {
    const data = clone();
    const entry = firstAudio(data) as { audio: { codec: string } };
    entry.audio.codec = "vorbis";
    expect(checkAudioRegistry(data).map((problem) => problem.problem)).toContain('codec "vorbis" is not opus');
  });

  it("catches a file over the 8 MB ceiling", () => {
    const data = clone();
    const entry = firstAudio(data) as { audio: { bytes: number } };
    entry.audio.bytes = 9 * 1024 * 1024;
    expect(checkAudioRegistry(data).map((problem) => problem.problem)).toContain(`${9 * 1024 * 1024} bytes is over the 8 MB ceiling`);
  });

  it("catches a non-audio row carrying audio metadata", () => {
    const data = clone();
    const entry = data.assets.find((candidate) => candidate.kind === "prop")!;
    (entry as { audio?: unknown }).audio = { bytes: 1, durationSec: 1, channels: 1, codec: "opus", loop: false, eventId: null };
    expect(checkAudioRegistry(data).map((problem) => problem.problem)).toContain('kind "prop" carries audio metadata');
  });
});
