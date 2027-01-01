/**
 * The wind bed reaches the graph, and it follows the ear.
 *
 * A table of gains that nothing schedules is a value written in one place and
 * read in another. This drives the real audio runtime with a stub AudioContext
 * and asks two things the other tests stop short of:
 *
 *  1. the bed loops the trimmed, folded buffer - not the decoded one, whose codec
 *     padding wraps silence into audio once per loop;
 *  2. the wind gain follows the listener's measured speed, and settles back to
 *     its rest level when the player stops.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createAudioRuntime } from "../../packages/game-runtime/src/audio-runtime.js";
import { WIND_BED_EVENTS, WIND_REST_DB, dbToGain, windSpeedGainDb } from "@echo/audio-system";
import { SPEEDS } from "@echo/gameplay";
import { audioEventDefinition } from "@echo/shared-contracts";
import type { Application } from "playcanvas";

const DECODED_FRAMES = 48000;
const DECODED_SILENCE = 2400;

interface Recorded {
  readonly initialValue: number;
  readonly targets: number[];
}

const gains: Recorded[] = [];
const started: { readonly buffer: { length: number } | null; readonly loop: boolean }[] = [];

/**
 * An AudioParam that records what was written to it.
 *
 * The runtime seeds a node by assigning `.value` straight after creating it, so
 * the record has to see the assignment: that seed is how the wind gain is told
 * apart from the zone gain, which is seeded with zero.
 */
const param = (record: Recorded | null, initial = 0) => {
  let value = initial;
  return {
    get value(): number {
      return value;
    },
    set value(next: number) {
      value = next;
      if (record !== null) record.initialValue = next;
    },
    setTargetAtTime(target: number) {
      record?.targets.push(target);
    },
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    cancelScheduledValues() {},
  };
};

const node = (extra: Record<string, unknown> = {}) => ({ connect() {}, disconnect() {}, ...extra });

/** A decoded buffer with the codec's own padding: silence at both edges. */
const makeBuffer = (channels: number, frames: number) => {
  const data = new Float32Array(frames);
  for (let index = DECODED_SILENCE; index < frames - DECODED_SILENCE; index += 1) {
    data[index] = Math.sin(index / 20) * 0.25;
  }
  return {
    duration: frames / 48000,
    length: frames,
    numberOfChannels: channels,
    sampleRate: 48000,
    getChannelData: () => data,
    copyToChannel: () => {},
  };
};

const makeContext = (): AudioContext => {
  const context = {
    currentTime: 0,
    sampleRate: 48000,
    state: "running",
    destination: node(),
    listener: {
      positionX: param(null), positionY: param(null), positionZ: param(null),
      forwardX: param(null), forwardY: param(null), forwardZ: param(null),
      upX: param(null), upY: param(null), upZ: param(null),
    },
    resume: async () => {},
    close: async () => {},
    createGain: () => {
      const record: Recorded = { initialValue: 1, targets: [] };
      gains.push(record);
      return node({ gain: param(record, 1) });
    },
    createBiquadFilter: () => node({ type: "lowpass", frequency: param(null, 1000), Q: param(null, 1) }),
    createDynamicsCompressor: () =>
      node({ threshold: param(null), knee: param(null), ratio: param(null), attack: param(null), release: param(null) }),
    createConvolver: () => node({ buffer: null }),
    createDelay: () => node({ delayTime: param(null, 0.01) }),
    createChannelSplitter: () => node({}),
    createChannelMerger: () => node({}),
    createPanner: () =>
      node({
        panningModel: "equalpower",
        distanceModel: "inverse",
        refDistance: 1,
        maxDistance: 100,
        rolloffFactor: 1,
        positionX: param(null), positionY: param(null), positionZ: param(null),
      }),
    createBuffer: (channels: number, frames: number) => makeBuffer(channels, frames),
    createBufferSource: () => {
      const source = node({
        buffer: null as { length: number } | null,
        loop: false,
        playbackRate: param(null, 1),
        onended: null,
        start() {
          started.push({ buffer: source.buffer, loop: source.loop });
        },
        stop() {},
      });
      return source;
    },
    decodeAudioData: async () => makeBuffer(1, DECODED_FRAMES),
  };
  return context as unknown as AudioContext;
};

const makeApp = () => {
  const handlers = new Map<string, Array<(payload: unknown) => void>>();
  return {
    root: { addChild() {}, destroy() {} },
    on: (event: string, handler: (payload: unknown) => void) => {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    },
    off: () => {},
    fire: (event: string, payload?: unknown) => {
      for (const handler of handlers.get(event) ?? []) handler(payload);
    },
  };
};

/** One zone, the open desert, wide enough that the listener is inside it. */
const level = {
  manifest: {
    levelId: "TEST",
    audioZones: [
      { id: "wind_open", shape: "box", bounds: [80, 30, 80], position: [0, 0, 0], profile: "desert_field" },
    ],
    audioEmitters: [],
    storyTriggers: [],
    entities: [],
  },
  entities: [],
};

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 40; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

describe("the wind bed is in the graph", () => {
  let position: [number, number, number];

  beforeEach(() => {
    gains.length = 0;
    started.length = 0;
    position = [0, 1.7, 0];
    const Ctor = function AudioContextStub() {
      return makeContext();
    };
    (globalThis as unknown as { window: unknown }).window = { AudioContext: Ctor };
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(64) });
  });

  const boot = async (
    audioMeta?: (assetId: string) => { gainDb?: number } | undefined,
    profileTrimDb?: (profileId: string) => number | undefined,
  ) => {
    const app = makeApp();
    const audio = createAudioRuntime({
      app: app as unknown as Application,
      level: level as never,
      assetUrl: () => "asset://bed",
      listener: () => ({ position, forward: [0, 0, -1] }),
      ...(audioMeta === undefined ? {} : { audioMeta }),
      ...(profileTrimDb === undefined ? {} : { profileTrimDb }),
    });
    await settle();
    return { app, audio };
  };

  it("starts a looping bed for the zone, from the folded buffer", async () => {
    const { app, audio } = await boot();
    app.fire("update", 0.1);
    await settle();

    expect(started.length).toBeGreaterThan(0);
    for (const source of started) {
      expect(source.loop).toBe(true);
      // The decoded file is DECODED_FRAMES long; the bed loops the trimmed and
      // folded one. A source still holding the decoded length is the click.
      expect(source.buffer?.length ?? DECODED_FRAMES).toBeLessThan(DECODED_FRAMES);
    }
    audio.dispose();
  });

  it("applies the level correction the registry measured for the file", async () => {
    // -60 dB is not any layer's own trim, so a gain node seeded with it can only
    // be the registry's correction reaching the graph. Without this, the number
    // the wind budget is computed from would be a number nobody applies.
    const windAssets = [...WIND_BED_EVENTS].map((eventId) => audioEventDefinition(eventId)?.variants[0] as string);
    // The profile's own trim is a second, separate correction: -40 dB here, so a
    // node seeded with it can only be the profile trim reaching the graph.
    const { app, audio } = await boot(
      (assetId) => (windAssets.includes(assetId) ? { gainDb: -60 } : undefined),
      () => -40,
    );
    app.fire("update", 0.1);
    await settle();

    const corrected = gains.filter((record) => Math.abs(record.initialValue - dbToGain(-60)) < 1e-6);
    expect(corrected.length, "the registry's correction never reached a layer gain").toBeGreaterThan(0);
    const trimmed = gains.filter((record) => Math.abs(record.initialValue - dbToGain(-40)) < 1e-6);
    expect(trimmed.length, "the profile trim never reached a layer gain").toBeGreaterThan(0);
    audio.dispose();
  });

  it("opens the wind as the listener speeds up, and closes it when they stop", async () => {
    const { app, audio } = await boot();
    app.fire("update", 0.1);
    await settle();

    // The walk the game actually runs at, ten frames a second. Taken from SPEEDS
    // and not typed: this is the assertion that catches the bed being wired to a
    // speed the player no longer moves at.
    for (let frame = 0; frame < 30; frame += 1) {
      position = [position[0] + SPEEDS["stand:walk"] * 0.1, position[1], position[2]];
      app.fire("update", 0.1);
      await Promise.resolve();
    }

    // The wind gain is the node the runtime seeds with the rest level and then
    // ramps: the zone gain starts at zero, and a layer gain is seeded once and
    // never touched again. The bed's own offset voice happens to sit at exactly
    // the rest level (-6 dB), which is why the ramp is part of the signature.
    const restGain = dbToGain(windSpeedGainDb(0, SPEEDS["stand:walk"]));
    const wind = gains.filter((record) => Math.abs(record.initialValue - restGain) < 1e-6 && record.targets.length > 0);
    expect(wind.length, "no gain node was seeded with the rest level and ramped").toBe(1);
    const windGain = wind[0] as Recorded;
    const moving = windGain.targets[windGain.targets.length - 1] ?? 0;
    expect(moving).toBeGreaterThan(0.97);

    // Standing still: the bed falls back to its rest level.
    for (let frame = 0; frame < 60; frame += 1) {
      app.fire("update", 0.1);
      await Promise.resolve();
    }
    const stopped = windGain.targets[windGain.targets.length - 1] ?? 0;
    expect(stopped).toBeCloseTo(restGain, 2);
    expect(WIND_REST_DB).toBeLessThan(0);
    audio.dispose();
  });
});
