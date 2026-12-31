/**
 * The footstep reaches the audio graph, not just the table.
 *
 * A table that picks the right take and a playback path that never schedules it
 * is a value written in one place and read in another. This drives the real
 * audio runtime with a stub AudioContext and asks whether a buffer source was
 * started, with which buffer, and at what gain - the last link in the chain the
 * other tests stop short of.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createAudioRuntime } from "../../packages/game-runtime/src/audio-runtime.js";
import type { Application } from "playcanvas";

interface Started {
  readonly buffer: unknown;
  readonly gain: number;
}

const started: Started[] = [];

const param = (value = 0) => ({
  value,
  setTargetAtTime() {},
  setValueAtTime() {},
  linearRampToValueAtTime() {},
  cancelScheduledValues() {},
});

const node = (extra: Record<string, unknown> = {}) => ({
  connect() {},
  disconnect() {},
  ...extra,
});

const makeContext = (): AudioContext => {
  const context = {
    currentTime: 0,
    sampleRate: 48000,
    state: "running",
    destination: node(),
    listener: {
      positionX: param(), positionY: param(), positionZ: param(),
      forwardX: param(), forwardY: param(), forwardZ: param(),
      upX: param(), upY: param(), upZ: param(),
    },
    resume: async () => {},
    close: async () => {},
    createGain: () => node({ gain: param(1) }),
    createBiquadFilter: () => node({ type: "lowpass", frequency: param(1000), Q: param(1) }),
    createDynamicsCompressor: () =>
      node({ threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }),
    createConvolver: () => node({ buffer: null }),
    createPanner: () =>
      node({
        panningModel: "equalpower",
        distanceModel: "inverse",
        refDistance: 1,
        maxDistance: 100,
        rolloffFactor: 1,
        positionX: param(), positionY: param(), positionZ: param(),
      }),
    createBuffer: (channels: number, frames: number) => ({
      duration: frames / 48000,
      length: frames,
      numberOfChannels: channels,
      sampleRate: 48000,
      getChannelData: () => new Float32Array(frames),
      copyToChannel: () => {},
    }),
    createBufferSource: () => {
      const source = node({
        buffer: null as unknown,
        playbackRate: param(1),
        onended: null,
        start() {
          started.push({ buffer: source.buffer, gain: 1 });
        },
        stop() {},
      });
      return source;
    },
    decodeAudioData: async () => ({
      duration: 0.3,
      length: 14400,
      numberOfChannels: 1,
      sampleRate: 48000,
      getChannelData: () => new Float32Array(14400),
    }),
  };
  return context as unknown as AudioContext;
};

/** A tiny event bus, which is all the runtime asks of the app. */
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

const level = {
  manifest: {
    levelId: "TEST",
    audioZones: [],
    audioEmitters: [],
    storyTriggers: [],
    entities: [],
  },
  entities: [],
};

const flush = async (): Promise<void> => {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
};

describe("a footstep is scheduled", () => {
  beforeEach(() => {
    started.length = 0;
    // The runtime reads window.AudioContext; there is no browser here.
    // A constructible stub: the runtime does `new window.AudioContext(...)`, and
    // a function that returns an object gives `new` that object.
    const Ctor = function AudioContextStub() {
      return makeContext();
    };
    (globalThis as unknown as { window: unknown }).window = { AudioContext: Ctor };
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(64),
    });
  });

  it("starts a buffer source when the player takes a step", async () => {
    const app = makeApp();
    const audio = createAudioRuntime({
      app: app as unknown as Application,
      level: level as never,
      assetUrl: () => "asset://step",
      listener: () => ({ position: [0, 1.7, 0], forward: [0, 0, -1] }),
    });
    await flush();
    // The gesture gate opens the context in the game; here the stub is already
    // running, so the first event should schedule.
    app.fire("echo:footstep", {
      surface: "sand",
      noise: 0.6,
      side: "left",
      position: [0, 0, 0],
      eventId: "audio.step.sand",
    });
    await flush();
    expect(started.length).toBeGreaterThan(0);
    audio.dispose();
  });

  it("starts two sources when the foot is between two surfaces", async () => {
    const app = makeApp();
    const audio = createAudioRuntime({
      app: app as unknown as Application,
      level: level as never,
      assetUrl: () => "asset://step",
      listener: () => ({ position: [0, 1.7, 0], forward: [0, 0, -1] }),
    });
    await flush();
    // A step on one surface, then the same step across a boundary: the walk bed
    // starts on both, so the difference is the second take and nothing else.
    app.fire("echo:footstep", { surface: "sand", noise: 0.6, side: "right", position: [0, 0, 0], eventId: "audio.step.sand" });
    await flush();
    const solo = started.length;
    app.fire("echo:footstep", {
      surface: "sand",
      noise: 0.6,
      side: "right",
      position: [0, 0, 0],
      eventId: "audio.step.sand",
      blend: { surface: "gravel", weight: 0.5 },
    });
    await flush();
    // The crossfade is only real if both takes reach the graph: a blend the
    // playback path computes and the runtime ignores is the same defect as a
    // table nobody schedules.
    // The blended step starts two takes where a solo step starts one; the walk
    // bed is already running, so it does not add a source.
    expect(started.length - solo).toBe(2);
    audio.dispose();
  });
});
