/**
 * In-page globals written by the runtime (packages/game-runtime/src/boot.ts and
 * bench/harness.ts) and read from page.evaluate().
 */
interface EchoAppStatus {
  readonly state: "booting" | "ready" | "error";
  readonly levelId: string | null;
  readonly entityCount: number;
  readonly frameCount: number;
  readonly issues: readonly { readonly path: string; readonly code: string; readonly message: string }[];
  readonly warnings: readonly { readonly path: string; readonly code: string; readonly message: string }[];
  readonly glRenderer: string | null;
  /**
   * The exposure the scene rendered at, published so a capture can prove it.
   *
   * This copy of `AppStatus` was missing it, and `check-desktop-bundle.ts` reads
   * it: a check that photographs a frame at the wrong exposure cannot say so
   * through a declaration that does not admit the field exists.
   */
  readonly exposure: number | null;
}

interface EchoBenchApi {
  run(options?: { durationMs?: number; warmupMs?: number }): Promise<unknown>;
  status(): "idle" | "running" | "done";
  result(): unknown;
}

interface EchoThreatApi {
  snapshot(): { state: string; awareness: number; target: readonly [number, number, number] | null; warning: boolean };
  hearNoise(kind: string, intensity: number, position: readonly [number, number, number], decoy?: boolean): void;
}

interface EchoPlayerSnapshot {
  readonly position: readonly [number, number, number];
  readonly eye: readonly [number, number, number];
  readonly yaw: number;
  readonly pitch: number;
  readonly stance: "stand" | "crouch";
  readonly speed: number;
  readonly onGround: boolean;
  /** 0..1 through the current step; 0 is a foot plant. */
  readonly phase: number;
  readonly planted: "left" | "right";
}

interface EchoInteractionApi {
  state(): Record<string, number | boolean | string | null>;
  prompt(): { interactionId: string; ar: string; en: string } | null;
  interact(): Promise<{ interactionId: string; events: readonly unknown[] } | null>;
}

interface EchoPlayerApi {
  setView(position: readonly [number, number, number], yawDegrees: number, pitchDegrees: number): void;
  setViewFree?(position: readonly [number, number, number], yawDegrees: number, pitchDegrees: number): void;
  /** Poses the eye at an absolute height. The capture tool's only pose call. */
  setEye?(eye: readonly [number, number, number], yawDegrees: number, pitchDegrees: number): void;
  /** The ground under a point, so a viewpoint's height is a property of the level. */
  groundAt?(x: number, z: number): number;
  /** First person is the game; third person exists so the body can be seen. */
  setMode(mode: "first" | "third"): void;
  toggleMode(): void;
  readonly mode: "first" | "third";
  /** Capture-only: hold a movement input so a frame shows the figure walking. */
  setInput(input: { forward?: number; strafe?: number; jog?: boolean; crouch?: boolean } | null): void;
  snapshot(): EchoPlayerSnapshot;
  prompt(): { ar: string; en: string; interactionId: string } | null;
}

interface EchoProbeMeasurement {
  readonly assetId: string;
  readonly frames: number;
  readonly peak: number;
  readonly rms: number;
  readonly tailRms: number;
}

interface EchoAudioSnapshot {
  readonly contextState: string;
  readonly contextTime: number;
  readonly nowMs: number;
  readonly ready: boolean;
  readonly eventsPlayed: number;
  readonly activeSources: number;
  readonly lastEvents: readonly {
    readonly eventId: string;
    readonly assetId: string;
    readonly gain: number;
    readonly cutoffHz: number;
    readonly distance: number;
    readonly occlusion: number;
    readonly atMs: number;
  }[];
  readonly undecodedAssets: readonly string[];
  readonly zones: readonly { readonly id: string; readonly profile: string; readonly weight: number; readonly playing: boolean; readonly voices: number }[];
  readonly emitters: number;
  readonly windBed: { readonly speedMps: number; readonly gainDb: number };
  readonly reverbSpace: string;
  readonly reverbsLoaded: readonly string[];
  readonly listener: readonly [number, number, number];
  readonly decodedAssets: number;
  readonly failedAssets: readonly string[];
}

interface EchoAudioApi {
  readonly ready: boolean;
  unlock(): Promise<void>;
  music(): { eventId: string | null; assetId: string | null; loop: boolean; playing: boolean; gain: number };
  walkBed(): { eventId: string; assetId: string; surface: string; playing: boolean; gain: number } | null;
  stopMusic(options?: { fadeSeconds?: number }): void;
  playEvent(eventId: string, options?: { position?: readonly [number, number, number]; gainDb?: number }): unknown;
  snapshot(): EchoAudioSnapshot;
  preloadAll(): Promise<readonly string[]>;
  loopDurationSec(assetId: string): Promise<number | null>;
  widthProof(
    assetId: string,
    seconds?: number,
  ): Promise<{
    assetId: string;
    monoCorrelation: number;
    widenedCorrelation: number;
    monoSideRms: number;
    widenedSideRms: number;
    monoSumDropDb: number;
    delayMs: number;
  } | null>;
  loopProof(
    assetId: string,
    seconds?: number,
  ): Promise<{
    assetId: string;
    seconds: number;
    samplesPerLoop: number;
    wraps: number;
    rawWrapDelta: number;
    trimmedWrapDelta: number;
    internalP99: number;
    trimmedStartSamples: number;
    trimmedEndSamples: number;
  } | null>;
  probe(
    requests: readonly {
      assetId: string;
      distanceMetres?: number;
      occlusion?: number;
      gainDb?: number;
      reverb?: "open_air" | "small_room" | "corridor" | "tunnel";
    }[],
  ): Promise<readonly EchoProbeMeasurement[]>;
  measureLive(milliseconds: number): Promise<{ rms: number; peak: number }>;
  setPreset(preset: "headphones" | "speakers" | "night"): void;
}

declare global {
  interface Window {
    __ECHO_APP__?: EchoAppStatus;
    __ECHO_BENCH__?: EchoBenchApi;
    __ECHO_BENCH_RESULT__?: unknown;
    __ECHO_PLAYER__?: EchoPlayerApi;
    __ECHO_INTERACTION__?: EchoInteractionApi;
    __ECHO_THREAT__?: EchoThreatApi;
    __ECHO_AUDIO__?: EchoAudioApi;
  __ECHO_AUDIO_GATE__?: { readonly element: HTMLElement; unlocks(): number };
  __ECHO_MUSIC__?: {
    snapshot(): {
      cue: string | null;
      name: string | null;
      loop: boolean;
      reason: string;
      playing: boolean;
      night: boolean;
      bigBeats: number;
      trenchHeldSeconds: number;
      interactions: number;
    };
    nightfall(): boolean;
    bigBeat(): boolean;
  };
    __ECHO_RECORDER__?: {
      snapshot(): unknown;
      press(): void;
      release(): void;
      cycleFilter(): void;
      playAtCrosshair(): void;
      selectClip(index: number): void;
      answer(puzzleId: string, value: string): boolean;
    };
    __ECHO_SAVE__?: {
      save(slot: string): Promise<unknown>;
      load(slot: string): Promise<unknown>;
      list(): Promise<readonly { slot: string; savedAt: string; chapter: string }[]>;
      autosave(): Promise<unknown>;
      capture(): unknown;
      lastSavedAt(): string | null;
    };
  }
}

export {};
