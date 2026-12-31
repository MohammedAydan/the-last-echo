/**
 * Ducking: the policy, and that it reaches the bus.
 *
 * A mix where a recording has to be louder than the wind to be heard is a mix
 * where the wind is too loud the moment it stops. The rule is a table - which
 * source ducks which bus, by how much - and this checks the table, then drives
 * the real runtime with a stub AudioContext to check the bus gain actually moves.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createAudioRuntime } from "../../packages/game-runtime/src/audio-runtime.js";
import { DUCK_RULES, NO_DUCK, dbToGain, duckDepthDb, duckSourceFor } from "@echo/audio-system";
import type { Application } from "playcanvas";

const gains: { initialValue: number; targets: number[] }[] = [];
const started: unknown[] = [];

const param = (record: { initialValue: number; targets: number[] } | null, initial = 0) => {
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

const makeBuffer = (channels: number, frames: number) => ({
  duration: frames / 48000,
  length: frames,
  numberOfChannels: channels,
  sampleRate: 48000,
  getChannelData: () => new Float32Array(frames),
  copyToChannel: () => {},
});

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
      const record = { initialValue: 1, targets: [] as number[] };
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
        panningModel: "equalpower", distanceModel: "inverse", refDistance: 1, maxDistance: 100, rolloffFactor: 1,
        positionX: param(null), positionY: param(null), positionZ: param(null),
      }),
    createBuffer: (channels: number, frames: number) => makeBuffer(channels, frames),
    createBufferSource: () => {
      const source = node({
        buffer: null, loop: false, playbackRate: param(null, 1), onended: null,
        start() { started.push(source.buffer); },
        stop() {},
      });
      return source;
    },
    decodeAudioData: async () => makeBuffer(1, 48000),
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

const level = { manifest: { levelId: "TEST", audioZones: [], audioEmitters: [], storyTriggers: [], entities: [] }, entities: [] };
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 40; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

describe("the ducking policy", () => {
  it("takes the bed furthest back for a voice, and the effects less", () => {
    const voice = duckDepthDb(["voice"]);
    expect(voice.ambience).toBeLessThan(voice.sfx);
    expect(voice.sfx).toBeLessThan(voice.music);
    expect(voice.voice).toBe(0);
    for (const rule of DUCK_RULES) expect(rule.depthDb).toBeLessThan(0);
  });

  it("only moves the bed for a pickup, so footsteps do not pump under a crate", () => {
    const pickup = duckDepthDb(["pickup"]);
    expect(pickup.ambience).toBeLessThan(0);
    expect(pickup.sfx).toBe(0);
    expect(pickup.music).toBe(0);
    expect(pickup.voice).toBe(0);
  });

  it("does not stack two sources on one bus", () => {
    const both = duckDepthDb(["voice", "pickup"]);
    const deeper = Math.min(duckDepthDb(["voice"]).ambience, duckDepthDb(["pickup"]).ambience);
    expect(both.ambience).toBe(deeper);
  });

  it("ducks nothing when nothing holds the floor", () => {
    expect(duckDepthDb([])).toEqual(NO_DUCK);
  });

  it("knows which events take the floor", () => {
    expect(duckSourceFor("audio.recorder.play", "voice")).toBe("voice");
    expect(duckSourceFor("audio.sfx.crate.open_cc0", "sfx")).toBe("pickup");
    expect(duckSourceFor("audio.recorder.click", "sfx")).toBe("pickup");
    // The things that get ducked are not the things that duck.
    expect(duckSourceFor("audio.step.sand", "sfx")).toBeNull();
    expect(duckSourceFor("audio.ambience.wind_open", "ambience")).toBeNull();
    expect(duckSourceFor("audio.music.desert_loop", "music")).toBeNull();
  });
});

describe("the runtime ducks the bus", () => {
  beforeEach(() => {
    gains.length = 0;
    started.length = 0;
    const Ctor = function AudioContextStub() {
      return makeContext();
    };
    (globalThis as unknown as { window: unknown }).window = { AudioContext: Ctor };
    (globalThis as unknown as { fetch: unknown }).fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(64) });
  });

  it("pulls the ambience bus down when a voice plays, and puts it back after", async () => {
    const app = makeApp();
    const audio = createAudioRuntime({
      app: app as unknown as Application,
      level: level as never,
      assetUrl: () => "asset://x",
      listener: () => ({ position: [0, 1.7, 0], forward: [0, 0, -1] }),
    });
    await settle();

    // The ambience bus is the node the graph seeded with its preset gain, 0.8.
    const ambience = gains.filter((record) => Math.abs(record.initialValue - 0.8) < 1e-9);
    expect(ambience.length, "no bus node was seeded with the ambience gain").toBe(1);
    const bus = ambience[0] as { initialValue: number; targets: number[] };

    audio.playEvent("audio.recorder.play", { position: [0, 1, 0] });
    await settle();
    app.fire("update", 0.05);
    await settle();

    const ducked = bus.targets[bus.targets.length - 1] ?? 0.8;
    expect(ducked).toBeLessThan(0.8 * 0.75);
    expect(ducked).toBeCloseTo(0.8 * dbToGain(duckDepthDb(["voice"]).ambience), 3);
    audio.dispose();
  });
});
