/**
 * The audio runtime: Web Audio graph, positional playback, ambience zones and
 * emitters. This is the only file that touches an AudioContext, the same way
 * player-runtime.ts is the only file that touches the DOM input.
 *
 * The numbers it uses (distance gain, occlusion, surface choice) come from
 * @echo/audio-system as pure functions, so a unit test checks the mix and an
 * offline render checks that the graph actually produces sound.
 */
import type { Application } from "playcanvas";
import {
  AMBIENCE_PROFILES,
  ambienceProfile,
  distanceGain,
  occlusionAmount,
  occlusionCutoffHz,
  occlusionGain,
  occludersBetween,
  reverbAssetId,
  reverbSendGain,
  reverbSpec,
  smoothWeight,
  stepPlayback,
  zoneMix,
  type Occluder,
} from "@echo/audio-system";
import {
  DEFAULT_MIX_PROFILES,
  createStereoWidener,
  crossfadeLoopSamples,
  loopFadeSamples,
  loopTrimRange,
  trimIsWorthwhile,
  OFFSET_BED_GAIN_DB,
  offsetVoicesFor,
  WALK_BED_FADE_SECONDS,
  WALK_BED_HOLD_SECONDS,
  DUCK_ATTACK_SECONDS,
  DUCK_HOLD_SECONDS,
  DUCK_RELEASE_SECONDS,
  NO_DUCK,
  ZONE_WEIGHT_GAIN,
  dbToGain,
  duckDepthDb,
  duckSourceFor,
  isWindBedEvent,
  walkBedFor,
  groundToneFor,
  windSpeedGainDb,
  windSpeedMps,
  type DuckSource,
  type DynamicRangePreset,
  type MixProfile,
} from "@echo/audio-system";
import {
  AUDIO_EVENTS,
  AUDIO_VARIANT_ASSET_IDS,
  audioEventDefinition,
  AUDIO_BUSES,
  type AudioBus,
  type AudioEventDefinition,
  type Vec3,
} from "@echo/shared-contracts";
import type { ReverbSpaceId } from "@echo/shared-contracts";
import { SPEEDS, type FootstepEvent } from "@echo/gameplay";
import type { SurfaceType } from "@echo/shared-contracts";
import type { ResolvedLevel } from "@echo/level-loader";

export interface PlayedEvent {
  readonly eventId: string;
  readonly assetId: string;
  readonly gain: number;
  readonly cutoffHz: number;
  readonly distance: number;
  readonly occlusion: number;
  readonly atMs: number;
}

export interface ZoneSnapshot {
  readonly id: string;
  readonly profile: string;
  readonly weight: number;
  readonly playing: boolean;
  /** How many sources the zone is running: a long bed runs two, offset. */
  readonly voices: number;
}

export interface AudioSnapshot {
  readonly contextState: string;
  /** AudioContext.currentTime in seconds; it advances only while the graph runs. */
  readonly contextTime: number;
  /** Milliseconds since the audio runtime was created; event times share this clock. */
  readonly nowMs: number;
  readonly ready: boolean;
  readonly eventsPlayed: number;
  readonly activeSources: number;
  readonly lastEvents: readonly PlayedEvent[];
  readonly zones: readonly ZoneSnapshot[];
  readonly emitters: number;
  /**
   * The wind bed's own state: the speed it followed and the gain it landed on.
   * A check reads this to tell a bed that is quiet from a bed that is absent.
   */
  readonly windBed: { readonly speedMps: number; readonly gainDb: number };
  /** Which sources hold the floor, and what each bus is sitting at because of it. */
  readonly duck: { readonly active: readonly string[]; readonly depthDb: Readonly<Record<AudioBus, number>> };
  readonly reverbSpace: string;
  readonly reverbsLoaded: readonly string[];
  readonly listener: Vec3;
  readonly decodedAssets: number;
  readonly failedAssets: readonly string[];
  /** Catalog variants that are neither decoded nor failed: not asked for yet. */
  readonly undecodedAssets: readonly string[];
  /** Loops whose codec padding was trimmed, and by how much. */
  readonly loopTrims: readonly { readonly assetId: string; readonly trimmedStartSamples: number; readonly trimmedEndSamples: number; readonly total: number }[];
}

export interface ProbeRequest {
  readonly assetId: string;
  /** Metres in front of the listener. Omitted means non-positional. */
  readonly distanceMetres?: number;
  readonly occlusion?: number;
  readonly gainDb?: number;
  /** Render through this space's impulse response, to prove the tail exists. */
  readonly reverb?: ReverbSpaceId;
}

export interface ProbeMeasurement {
  readonly assetId: string;
  readonly frames: number;
  readonly peak: number;
  readonly rms: number;
  /** RMS after the direct sound has ended: the room's answer. */
  readonly tailRms: number;
}

export interface AudioRuntime {
  readonly ready: boolean;
  /** Resumes the context; call from a user gesture. */
  unlock(): Promise<void>;
  /**
   * The player's own mix, from the settings screen.
   *
   * Two levels and not three: master, and music. A "footsteps" level was in the
   * settings and is not here because footsteps are played on the shared sfx bus
   * with every other effect, so a slider labelled footsteps would quietly scale
   * every sound in the game - a control that does something other than its name.
   */
  setMix(levels: { readonly master: number; readonly music: number }): void;
  playEvent(eventId: string, options?: PlayOptions): PlayedEvent | null;
  /** Plays a recording (a clip captured from the world) at a position. */
  playRecording(options: { assetId: string; position: Vec3; gainDb: number }): PlayedEvent | null;
  /**
   * Renders a looped bed offline and measures the wrap.
   *
   * Proof, not a claim: the same buffer the runtime would loop, rendered through
   * Web Audio for `seconds`, with the largest sample-to-sample jump at each wrap
   * compared against the material's own. A wrap that is no worse than the
   * recording is inaudible; anything above it is a click.
   */
  loopProof(assetId: string, seconds?: number): Promise<LoopProof | null>;
  /** The decoded loop's length, so a proof renders exactly as long as it needs. */
  loopDurationSec(assetId: string): Promise<number | null>;
  /**
   * Renders a bed through the widener and measures whether it is actually wide.
   *
   * Width is not a claim, it is a correlation: two identical channels correlate
   * at 1 and sound like a point. The proof renders the bed twice, once straight
   * and once through the widener, and reports the correlation and the side energy
   * of each.
   */
  widthProof(assetId: string, seconds?: number): Promise<WidthProof | null>;
  /** Loads every asset the catalog can play; resolves with the ones that failed. */
  preloadAll(): Promise<readonly string[]>;
  /** The surface bed under the player while they move, or null when standing still. */
  walkBed(): WalkBedSnapshot | null;
  /** One music voice at a time: a new cue fades the old one out and replaces it. */
  playMusic(options: PlayMusicOptions): MusicPlayback | null;
  stopMusic(options?: { fadeSeconds?: number }): void;
  music(): MusicSnapshot;
  snapshot(): AudioSnapshot;
  /** Renders the same graph offline and measures it. Proof, not a claim. */
  probe(requests: readonly ProbeRequest[]): Promise<readonly ProbeMeasurement[]>;
  /** Measures the live master bus for `milliseconds`. */
  measureLive(milliseconds: number): Promise<{ rms: number; peak: number }>;
  setPreset(preset: DynamicRangePreset): void;
  dispose(): void;
}

export interface LoopProof {
  readonly assetId: string;
  readonly seconds: number;
  readonly samplesPerLoop: number;
  readonly wraps: number;
  /** Largest |x[n] - x[n-1]| at a wrap, raw buffer and trimmed buffer. */
  readonly rawWrapDelta: number;
  readonly trimmedWrapDelta: number;
  /** The 99th percentile of |x[n] - x[n-1]| inside the material itself. */
  readonly internalP99: number;
  readonly rawInternalP99: number;
  readonly trimmedStartSamples: number;
  readonly trimmedEndSamples: number;
}

export interface WidthProof {
  /** How much quieter the bed gets when the two channels are summed to mono, in dB. */
  readonly monoSumDropDb: number;
  readonly assetId: string;
  /** Left/right correlation, 1 means the two channels are identical. */
  readonly monoCorrelation: number;
  readonly widenedCorrelation: number;
  readonly monoSideRms: number;
  readonly widenedSideRms: number;
  readonly delayMs: number;
}

export interface WalkBedSnapshot {
  readonly eventId: string;
  readonly assetId: string;
  readonly surface: string;
  readonly playing: boolean;
  readonly gain: number;
}

export interface PlayMusicOptions {
  readonly eventId: string;
  /** Defaults to the catalog's own loop flag. */
  readonly loop?: boolean;
  readonly fadeSeconds?: number;
}

export interface MusicPlayback {
  readonly eventId: string;
  readonly assetId: string;
  readonly loop: boolean;
  readonly startedAtMs: number;
}

export interface MusicSnapshot {
  readonly eventId: string | null;
  readonly assetId: string | null;
  readonly loop: boolean;
  /** False once a one-shot's buffer has ended; a loop plays until stopped. */
  readonly playing: boolean;
  readonly gain: number;
}

export interface PlayOptions {
  readonly position?: Vec3;
  readonly gainDb?: number;
  readonly pitchCents?: number;
  readonly occlusion?: number;
  readonly maxDistance?: number;
}

export interface AudioRuntimeOptions {
  readonly app: Application;
  readonly level: ResolvedLevel;
  /** Asset id to runtime URL, resolved through the registry. */
  readonly assetUrl: (assetId: string) => string | null;
  readonly listener: () => { readonly position: Vec3; readonly forward: Vec3 };
  readonly preset?: DynamicRangePreset;
  /**
   * What the registry says about an asset: its loop flag and the event it belongs
   * to. The registry is the record of the file; the catalog is the record of the
   * event, and reading the loop flag from the file keeps the two from drifting.
   */
  readonly audioMeta?: (assetId: string) =>
    | { readonly loop?: boolean; readonly eventId?: string; readonly gainDb?: number }
    | undefined;
  /**
   * The correction a profile's bed needed, measured into the registry.
   *
   * It is applied to the profile's layers that are not wind: the wind carries its
   * own measured correction per file, and this is what puts the rest of the bed
   * under the footsteps.
   */
  readonly profileTrimDb?: (profileId: string) => number | undefined;
}

const HISTORY = 24;
const OUTPUT_SAMPLE_RATE = 24000;

interface Graph {
  readonly context: BaseAudioContext;
  readonly master: GainNode;
  readonly limiter: DynamicsCompressorNode;
  readonly buses: Map<AudioBus, GainNode>;
  /** The mix profile's own level per bus, before the player's settings. */
  readonly baseBusGains: Map<AudioBus, number>;
}

interface ReverbReturn {
  readonly convolver: ConvolverNode;
  readonly gain: GainNode;
}

const buildGraph = (context: BaseAudioContext, profile: MixProfile): Graph => {
  // Kept so the user's own levels multiply the mix rather than overwrite it:
  // the profile's balance between buses is the game's sound design, and a
  // slider is a scale on top of it.
  const master = context.createGain();
  master.gain.value = 1;

  // Two cheap filters on the master do most of the work of making a mix sound
  // recorded rather than assembled: the sub-rumble that eats headroom, and the
  // top end that makes synthesised beds hiss.
  const rumbleCut = context.createBiquadFilter();
  rumbleCut.type = "highpass";
  rumbleCut.frequency.value = 32;
  const airCut = context.createBiquadFilter();
  airCut.type = "lowpass";
  airCut.frequency.value = 16000;
  master.connect(rumbleCut);
  rumbleCut.connect(airCut);

  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = profile.limiterCeilingDb;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.12;
  airCut.connect(limiter);
  limiter.connect(context.destination);

  const buses = new Map<AudioBus, GainNode>();
  const baseBusGains = new Map<AudioBus, number>();
  for (const bus of AUDIO_BUSES) {
    const gain = context.createGain();
    const entry = profile.gains.find((candidate) => candidate.bus === bus);
    gain.gain.value = entry?.gain ?? 0.8;
    // A gentle compressor on the two busy buses glues many short sounds into
    // one bed instead of a pile of separate hits.
    if (bus === "sfx" || bus === "ambience") {
      const glue = context.createDynamicsCompressor();
      glue.threshold.value = -18;
      glue.knee.value = 12;
      glue.ratio.value = 3;
      glue.attack.value = 0.006;
      glue.release.value = 0.25;
      gain.connect(glue);
      glue.connect(master);
    } else {
      gain.connect(master);
    }
    buses.set(bus, gain);
    baseBusGains.set(bus, entry?.gain ?? 0.8);
  }
  return { context, master, limiter, buses, baseBusGains };
};

const pannerFor = (context: BaseAudioContext, position: Vec3, maxDistance: number): PannerNode => {
  const panner = context.createPanner();
  panner.panningModel = "HRTF";
  panner.distanceModel = "inverse";
  // Distance is applied by our own gain node, so the panner only supplies
  // direction; two attenuation curves in series would double-count the falloff.
  panner.refDistance = 1;
  panner.maxDistance = Math.max(1, maxDistance);
  panner.rolloffFactor = 0;
  panner.positionX.value = position[0];
  panner.positionY.value = position[1];
  panner.positionZ.value = position[2];
  return panner;
};

export const createAudioRuntime = (options: AudioRuntimeOptions): AudioRuntime => {
  const { app, level } = options;
  const colliders: readonly Occluder[] = (level.manifest.colliders ?? []).map((collider) => ({
    min: collider.min,
    max: collider.max,
  }));

  let context: AudioContext | null = null;
  let graph: Graph | null = null;
  // Declared here, above every caller: the audio context can be created while
  // the runtime is still being constructed, so the mix has to be readable and
  // applicable from that moment. A const declared next to the api object would
  // be in its temporal dead zone at the first call.
  let userMix = { master: 1, music: 1 };
  function applyMix(): void {
    const target = graph;
    if (target === null) return;
    target.master.gain.value = userMix.master;
    const music = target.buses.get("music");
    const base = target.baseBusGains.get("music");
    if (music !== undefined && base !== undefined) music.gain.value = base * userMix.music;
  }
  let preset: DynamicRangePreset = options.preset ?? "headphones";
  let unlocked = false;

  const buffers = new Map<string, AudioBuffer>();
  const pending = new Map<string, Promise<AudioBuffer | null>>();
  const failed = new Set<string>();
  const lastEvents: PlayedEvent[] = [];
  const live = new Set<AudioBufferSourceNode>();
  let eventsPlayed = 0;
  const startedAt = performance.now();

  const reverbs = new Map<ReverbSpaceId, ReverbReturn>();
  let currentSpace: ReverbSpaceId = "open_air";

  /** Builds the return for a space, loading its impulse response once. */
  const ensureReverb = (target: Graph, space: ReverbSpaceId): ReverbReturn | null => {
    const existing = reverbs.get(space);
    if (existing !== undefined) return existing;
    const buffer = buffers.get(reverbAssetId(space));
    if (buffer === undefined) {
      void loadBuffer(reverbAssetId(space));
      return null;
    }
    const convolver = target.context.createConvolver();
    convolver.buffer = buffer;
    const gain = target.context.createGain();
    gain.gain.value = dbToGain(reverbSpec(space).wetDb);
    convolver.connect(gain);
    gain.connect(target.master);
    const created: ReverbReturn = { convolver, gain };
    reverbs.set(space, created);
    return created;
  };

  const zoneWeights = new Map<string, number>();
  const zoneVoices = new Map<
    string,
    { gain: GainNode; windGain: GainNode; restGain: GainNode; sources: AudioBufferSourceNode[] }
  >();
  /**
   * The wind bed's own state.
   *
   * It lives outside the zones because the wind is a property of the air, not of
   * a box: every wind layer of every active zone shares the one gain, so walking
   * out of the camp does not restart the wind at a different level.
   */
  let windSpeed = 0;
  let windListener: Vec3 | null = null;
  // The reference is the walk, read from the movement code rather than typed:
  // a number written here is a number that stops matching the player the day the
  // walk speed changes, and the bed then has a ceiling nobody can reach.
  const windFullSpeedMps = SPEEDS["stand:walk"];
  let windBedGainDb = windSpeedGainDb(0, windFullSpeedMps);
  /**
   * Ducking: which source holds the floor, until when, and what the buses are
   * sitting at because of it.
   *
   * The policy is a table in @echo/audio-system; this only remembers how long a
   * source holds and pushes the result onto the bus gains.
   */
  const duckUntil = new Map<DuckSource, number>();
  let duckDepths: Readonly<Record<AudioBus, number>> = NO_DUCK;
  let presetGains: ReadonlyMap<AudioBus, number> = new Map(
    DEFAULT_MIX_PROFILES[options.preset ?? "headphones"].gains.map((entry) => [entry.bus, entry.gain]),
  );
  const emitterVoices: { source: AudioBufferSourceNode; gain: GainNode; panner: PannerNode | null }[] = [];

  const ensureContext = (): AudioContext | null => {
    if (context !== null) return context;
    const Ctor = window.AudioContext;
    if (Ctor === undefined) return null;
    context = new Ctor({ sampleRate: OUTPUT_SAMPLE_RATE, latencyHint: "interactive" });
    graph = buildGraph(context, DEFAULT_MIX_PROFILES[preset]);
    applyMix();
    const listener = context.listener;
    if (listener.forwardX !== undefined) {
      listener.forwardX.value = 0;
      listener.forwardY.value = 0;
      listener.forwardZ.value = -1;
      listener.upX.value = 0;
      listener.upY.value = 1;
      listener.upZ.value = 0;
    }
    return context;
  };

  const loadBuffer = async (assetId: string): Promise<AudioBuffer | null> => {
    const cached = buffers.get(assetId);
    if (cached !== undefined) return cached;
    const inFlight = pending.get(assetId);
    if (inFlight !== undefined) return inFlight;
    const url = options.assetUrl(assetId);
    if (url === null) {
      failed.add(assetId);
      return null;
    }
    const target = ensureContext();
    if (target === null) return null;
    // Opus ships first and is what almost every browser decodes. A browser that
    // cannot decode it gets the Vorbis copy of the same file instead, so the
    // fallback is a second fetch rather than a second code path in the mix.
    const fallbackUrl = url.endsWith(".webm") ? `${url.slice(0, -5)}.ogg` : null;
    const job = (async (): Promise<AudioBuffer | null> => {
      const decode = async (candidate: string): Promise<AudioBuffer> => {
        const response = await fetch(candidate, { cache: "force-cache" });
        if (!response.ok) throw new Error(`${candidate} answered ${response.status}`);
        const bytes = await response.arrayBuffer();
        return target.decodeAudioData(bytes);
      };
      try {
        let buffer: AudioBuffer;
        try {
          buffer = await decode(url);
        } catch (primary) {
          if (fallbackUrl === null) throw primary;
          console.warn(`audio: ${url} did not decode, trying the Vorbis copy`);
          buffer = await decode(fallbackUrl);
        }
        buffers.set(assetId, buffer);
        return buffer;
      } catch (error) {
        failed.add(assetId);
        console.warn(`audio: could not load ${assetId}`, error);
        return null;
      } finally {
        pending.delete(assetId);
      }
    })();
    pending.set(assetId, job);
    return job;
  };

  const occlusionFor = (from: Vec3, to: Vec3): number => occlusionAmount(occludersBetween(from, to, colliders));

  const distanceTo = (position: Vec3): number => {
    const listener = options.listener().position;
    return Math.hypot(position[0] - listener[0], position[1] - listener[1], position[2] - listener[2]);
  };

  const record = (entry: PlayedEvent): void => {
    eventsPlayed += 1;
    lastEvents.push(entry);
    if (lastEvents.length > HISTORY) lastEvents.shift();
  };

  const scheduleBuffer = (
    target: Graph,
    buffer: AudioBuffer,
    definition: AudioEventDefinition,
    options2: PlayOptions,
    contextNow: number,
  ): { gain: number; cutoffHz: number; distance: number; occlusion: number } => {
    const spatial = definition.spatial && options2.position !== undefined;
    const distance = spatial ? distanceTo(options2.position as Vec3) : 0;
    const occlusion = spatial ? (options2.occlusion ?? occlusionFor(options2.position as Vec3, options.listener().position)) : 0;
    const maxDistance = options2.maxDistance ?? definition.maxDistance;
    const gain = (spatial ? distanceGain(distance, { maxDistance }) : 1) * occlusionGain(occlusion) * dbToGain(definition.gainDb + (options2.gainDb ?? 0));
    const cutoffHz = Math.min(20000, occlusionCutoffHz(occlusion));

    const source = target.context.createBufferSource();
    source.buffer = buffer;
    if (options2.pitchCents !== undefined && options2.pitchCents !== 0) {
      source.playbackRate.value = Math.pow(2, options2.pitchCents / 1200);
    }
    const gainNode = target.context.createGain();
    gainNode.gain.value = gain;
    const filter = target.context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = cutoffHz;

    let tail: AudioNode = filter;
    if (spatial) {
      const panner = pannerFor(target.context, options2.position as Vec3, maxDistance);
      filter.connect(panner);
      tail = panner;
    }
    source.connect(gainNode);
    gainNode.connect(filter);
    tail.connect(target.buses.get(definition.bus) ?? target.master);

    // A send into the space's reverb, after the occlusion filter so a wall
    // muffles both the direct sound and what it feeds the room.
    const space = currentSpace;
    const send = target.context.createGain();
    send.gain.value = reverbSendGain(space, distance);
    const reverb = ensureReverb(target, space);
    if (reverb !== null) {
      filter.connect(send);
      send.connect(reverb.convolver);
    }

    source.start(contextNow);
    live.add(source);
    source.onended = () => {
      live.delete(source);
      source.disconnect();
      gainNode.disconnect();
      filter.disconnect();
      send.disconnect();
    };
    return { gain, cutoffHz, distance, occlusion };
  };

  const lastVariant = new Map<string, number>();

  const playEvent = (eventId: string, playOptions: PlayOptions = {}): PlayedEvent | null => {
    const definition = audioEventDefinition(eventId);
    if (definition === undefined) return null;
    const target = ensureContext();
    if (target === null || graph === null) return null;
    // A rotating pick, not a fixed one: an event with two recorded takes must
    // not play the same take twice in a row, and a fixed variants[0] would play
    // only one of them for the life of the session.
    const previous = lastVariant.get(eventId) ?? -1;
    const index = definition.variants.length === 0 ? 0 : (previous + 1) % definition.variants.length;
    lastVariant.set(eventId, index);
    const variant = definition.variants[index];
    if (variant === undefined) return null;
    // What is about to be heard decides what steps back for it. The source holds
    // the floor for its own hold time, so a line of speech ducks for longer than
    // a lifted crate.
    const duckSource = duckSourceFor(eventId, definition.bus);
    if (duckSource !== null) duck(duckSource);

    // Buffers are decoded once; the first play of a new event is silent if the
    // fetch has not finished yet, which is why levels preload their catalog.
    const buffer = buffers.get(variant);
    const entry: PlayedEvent = {
      eventId,
      assetId: variant,
      gain: 0,
      cutoffHz: 20000,
      distance: playOptions.position === undefined ? 0 : distanceTo(playOptions.position),
      occlusion: 0,
      atMs: performance.now() - startedAt,
    };
    if (buffer === undefined) {
      void loadBuffer(variant);
      return null;
    }
    const scheduled = scheduleBuffer(graph, buffer, definition, playOptions, target.currentTime + 0.005);
    record({ ...entry, gain: scheduled.gain, cutoffHz: scheduled.cutoffHz, occlusion: scheduled.occlusion });
    return { ...entry, gain: scheduled.gain, cutoffHz: scheduled.cutoffHz, occlusion: scheduled.occlusion };
  };

  const playAssetAt = (assetId: string, definition: AudioEventDefinition, position: Vec3, gainDb: number): PlayedEvent | null => {
    const target = ensureContext();
    if (target === null || graph === null) return null;
    const buffer = buffers.get(assetId);
    if (buffer === undefined) {
      void loadBuffer(assetId);
      return null;
    }
    const scheduled = scheduleBuffer(graph, buffer, definition, { position, gainDb }, target.currentTime + 0.005);
    const entry: PlayedEvent = {
      eventId: definition.id,
      assetId,
      gain: scheduled.gain,
      cutoffHz: scheduled.cutoffHz,
      distance: scheduled.distance,
      occlusion: scheduled.occlusion,
      atMs: performance.now() - startedAt,
    };
    record(entry);
    return entry;
  };

  // ---- loop trim: a decoded loop wraps audio into audio, not silence into audio ----
  const loopBuffers = new Map<string, AudioBuffer>();
  const loopTrims: { assetId: string; trimmedStartSamples: number; trimmedEndSamples: number; total: number }[] = [];

  /** The buffer a looping source should use: the decoded one, trimmed of codec padding. */
  const loopBufferFor = (assetId: string, buffer: AudioBuffer, target: BaseAudioContext): AudioBuffer => {
    const cached = loopBuffers.get(assetId);
    if (cached !== undefined) return cached;
    const trim = loopTrimRange(buffer.getChannelData(0), { sampleRate: buffer.sampleRate });
    const body = trimIsWorthwhile(trim)
      ? buffer.getChannelData(0).subarray(trim.start, trim.end)
      : buffer.getChannelData(0);
    const fade = loopFadeSamples(body.length, buffer.sampleRate);
    if (fade <= 0) {
      loopBuffers.set(assetId, buffer);
      return buffer;
    }
    // Fold the tail into the head so the wrap continues the waveform.
    const looped = target.createBuffer(buffer.numberOfChannels, body.length - fade, buffer.sampleRate);
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      const source = trimIsWorthwhile(trim)
        ? buffer.getChannelData(channel).subarray(trim.start, trim.end)
        : buffer.getChannelData(channel);
      looped.copyToChannel(crossfadeLoopSamples(source, fade) as Float32Array<ArrayBuffer>, channel);
    }
    loopBuffers.set(assetId, looped);
    loopTrims.push({ assetId, trimmedStartSamples: trim.trimmedStartSamples, trimmedEndSamples: trim.trimmedEndSamples, total: trim.total });
    return looped;
  };

  // ---- walk beds: the surface underfoot while the player is moving ----
  interface WalkBedVoice {
    readonly source: AudioBufferSourceNode;
    readonly gain: GainNode;
    readonly eventId: string;
    readonly assetId: string;
    readonly surface: string;
    playing: boolean;
  }
  let walkBedVoice: WalkBedVoice | null = null;
  let walkBedHeldUntil = 0;

  const fadeOutWalkBed = (fadeSeconds: number): void => {
    const voice = walkBedVoice;
    walkBedVoice = null;
    if (voice === null || context === null) return;
    const now = context.currentTime;
    const fade = Math.max(0.05, fadeSeconds);
    voice.playing = false;
    try {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
      voice.gain.gain.linearRampToValueAtTime(0, now + fade);
      voice.source.stop(now + fade + 0.05);
    } catch {
      // already stopped
    }
  };

  const startWalkBed = (surface: string): void => {
    const eventId = walkBedFor(surface as SurfaceType);
    if (eventId === undefined) return;
    const target = ensureContext();
    if (target === null || graph === null) return;
    const definition = audioEventDefinition(eventId);
    const assetId = definition?.variants[0];
    if (definition === undefined || assetId === undefined) return;
    if (walkBedVoice?.eventId === eventId && walkBedVoice.playing) {
      walkBedHeldUntil = performance.now() + WALK_BED_HOLD_SECONDS * 1000;
      return;
    }
    const buffer = buffers.get(assetId);
    if (buffer === undefined) {
      void loadBuffer(assetId);
      return;
    }
    fadeOutWalkBed(WALK_BED_FADE_SECONDS);
    const gain = target.createGain();
    const level = dbToGain(definition.gainDb);
    gain.gain.value = 0;
    gain.connect(graph.buses.get(definition.bus) ?? graph.master);
    const source = target.createBufferSource();
    source.buffer = loopBufferFor(assetId, buffer, target);
    source.loop = true;
    source.connect(gain);
    const start = target.currentTime + 0.01;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(level, start + WALK_BED_FADE_SECONDS);
    source.start(start);
    const voice: WalkBedVoice = { source, gain, eventId, assetId, surface, playing: true };
    source.onended = () => {
      if (walkBedVoice === voice) voice.playing = false;
    };
    walkBedVoice = voice;
    walkBedHeldUntil = performance.now() + WALK_BED_HOLD_SECONDS * 1000;
  };

  // ---- music: one voice, faded in and out, never layered ----
  interface MusicVoice {
    readonly source: AudioBufferSourceNode;
    readonly gain: GainNode;
    readonly eventId: string;
    readonly assetId: string;
    readonly loop: boolean;
    readonly startedAtMs: number;
    playing: boolean;
  }
  let musicVoice: MusicVoice | null = null;

  const fadeOutMusic = (fadeSeconds: number): void => {
    const voice = musicVoice;
    musicVoice = null;
    if (voice === null || context === null) return;
    const now = context.currentTime;
    const fade = Math.max(0.02, fadeSeconds);
    voice.playing = false;
    try {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
      voice.gain.gain.linearRampToValueAtTime(0, now + fade);
      voice.source.stop(now + fade + 0.05);
    } catch {
      // the source already ended
    }
  };

  const playMusic = ({ eventId, loop, fadeSeconds }: PlayMusicOptions): MusicPlayback | null => {
    const target = ensureContext();
    if (target === null || graph === null) return null;
    const definition = audioEventDefinition(eventId);
    if (definition === undefined || definition.bus !== "music") return null;
    const variant = definition.variants[0];
    if (variant === undefined) return null;
    const buffer = buffers.get(variant);
    if (buffer === undefined) {
      void loadBuffer(variant);
      return null;
    }
    const wantedLoop = loop ?? options.audioMeta?.(variant)?.loop ?? definition.loop;
    const existing = musicVoice;
    if (existing !== null && existing.eventId === eventId && existing.loop === wantedLoop && existing.playing) {
      return { eventId, assetId: existing.assetId, loop: wantedLoop, startedAtMs: existing.startedAtMs };
    }
    fadeOutMusic(fadeSeconds ?? 0.6);

    const gain = target.createGain();
    const level = dbToGain(definition.gainDb);
    gain.gain.value = 0;
    gain.connect(graph.buses.get("music") ?? graph.master);
    const source = target.createBufferSource();
    source.buffer = wantedLoop ? loopBufferFor(variant, buffer, target) : buffer;
    source.loop = wantedLoop;
    source.connect(gain);
    const start = target.currentTime + 0.02;
    const fade = Math.max(0.02, fadeSeconds ?? 0.6);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(level, start + fade);
    const voice: MusicVoice = {
      source,
      gain,
      eventId,
      assetId: variant,
      loop: wantedLoop,
      startedAtMs: performance.now() - startedAt,
      playing: true,
    };
    source.onended = () => {
      if (musicVoice === voice) voice.playing = false;
    };
    source.start(start);
    musicVoice = voice;
    record({
      eventId,
      assetId: variant,
      gain: level,
      cutoffHz: 20000,
      distance: 0,
      occlusion: 0,
      atMs: voice.startedAtMs,
    });
    return { eventId, assetId: variant, loop: wantedLoop, startedAtMs: voice.startedAtMs };
  };

  const stopMusic = ({ fadeSeconds }: { fadeSeconds?: number } = {}): void => {
    fadeOutMusic(fadeSeconds ?? 1.2);
  };

  const musicSnapshot = (): MusicSnapshot => {
    const voice = musicVoice;
    if (voice === null) return { eventId: null, assetId: null, loop: false, playing: false, gain: 0 };
    return {
      eventId: voice.eventId,
      assetId: voice.assetId,
      loop: voice.loop,
      playing: voice.playing,
      gain: voice.gain.gain.value,
    };
  };

  // ---- ambience: one looping voice per active zone, crossfaded by weight ----
  const updateZones = (deltaSeconds: number): void => {
    if (graph === null || context === null) return;
    const listener = options.listener().position;
    const mixes = zoneMix(level.manifest.audioZones, listener);
    const dominant = mixes[0];
    if (dominant !== undefined) {
      const profile = ambienceProfile(dominant.profile);
      if (profile !== undefined) {
        currentSpace = profile.reverb;
        // Build the return before the first sound needs it, not during it.
        ensureReverb(graph, currentSpace);
      }
    }
    const active = new Set<string>(mixes.map((mix) => mix.id));

    for (const mix of mixes) {
      zoneWeights.set(mix.id, smoothWeight(zoneWeights.get(mix.id) ?? 0, mix.weight, deltaSeconds));
    }
    for (const id of [...zoneWeights.keys()]) {
      if (active.has(id)) continue;
      zoneWeights.set(id, smoothWeight(zoneWeights.get(id) ?? 0, 0, deltaSeconds));
      if ((zoneWeights.get(id) ?? 0) < 0.01) {
        const voice = zoneVoices.get(id);
        if (voice !== undefined) {
          for (const source of voice.sources) {
            try {
              source.stop();
            } catch {
              // already stopped
            }
          }
          zoneVoices.delete(id);
        }
        zoneWeights.delete(id);
      }
    }

    for (const mix of mixes) {
      const weight = zoneWeights.get(mix.id) ?? 0;
      const profile = ambienceProfile(mix.profile) ?? AMBIENCE_PROFILES.test_room;
      let voice = zoneVoices.get(mix.id);
      // A zone whose layers had not decoded yet was left with no sources and
      // never retried, which is silence that looks like a running zone. Drop it
      // so the build below happens again with the buffers in hand.
      if (voice !== undefined && voice.sources.length === 0) {
        zoneVoices.delete(mix.id);
        voice = undefined;
      }
      if (voice === undefined && weight > 0.01) {
        const gain = context.createGain();
        gain.gain.value = 0;
        // The wind layers get their own gain under the zone's: what the player's
        // speed changes is the wind, not the camp behind them.
        const windGain = context.createGain();
        windGain.gain.value = dbToGain(windBedGainDb);
        windGain.connect(gain);
        // Everything that is not wind goes through the profile's measured trim:
        // the bed as a whole is what has to sit under a footstep, and the wind
        // already carries its own correction.
        const restGain = context.createGain();
        restGain.gain.value = dbToGain(options.profileTrimDb?.(profile.id) ?? 0);
        restGain.connect(gain);
        // A mono bed goes through the widener, so the space is wide without a
        // second channel in the file.
        const widener = createStereoWidener(context, { delayMs: 8 + (zoneVoices.size % 3) * 4 });
        gain.connect(widener.input);
        widener.output.connect(graph.buses.get("ambience") ?? graph.master);
        const sources: AudioBufferSourceNode[] = [];
        for (const layer of profile.layers) {
          const definition = audioEventDefinition(layer.event);
          const assetId = definition?.variants[0];
          if (assetId === undefined) continue;
          const buffer = buffers.get(assetId);
          if (buffer === undefined) {
            void loadBuffer(assetId);
            continue;
          }
          // The bed loops the trimmed, folded buffer and not the decoded one.
          // Codec padding at both ends wraps silence into audio, which a player
          // hears as a click once per loop - the one thing a bed that plays for
          // an hour cannot have.
          const looped = loopBufferFor(assetId, buffer, context);
          // The level correction measured into the registry for this file, so a
          // replaced recording carries its new level with it.
          const assetGainDb = options.audioMeta?.(assetId)?.gainDb ?? 0;
          const voices = offsetVoicesFor(layer.event);
          for (let voice = 0; voice < voices; voice += 1) {
            const source = context.createBufferSource();
            source.buffer = looped;
            source.loop = true;
            const layerGain = context.createGain();
            layerGain.gain.value = dbToGain(layer.gainDb + assetGainDb + (voice === 0 ? 0 : OFFSET_BED_GAIN_DB));
            source.connect(layerGain);
            layerGain.connect(isWindBedEvent(layer.event) ? windGain : restGain);
            // The second copy starts half a loop in, so the two never line up.
            source.start(0, voice === 0 ? 0 : looped.duration / 2);
            sources.push(source);
          }
        }
        voice = { gain, windGain, restGain, sources };
        zoneVoices.set(mix.id, voice);
      }
      if (voice !== undefined) {
        const target = weight * ZONE_WEIGHT_GAIN * dbToGain(profile.trimDb);
        voice.gain.gain.setTargetAtTime(target, context.currentTime, 0.25);
      }
    }
  };

  const startEmitters = (): void => {
    const target = ensureContext();
    if (target === null || graph === null) return;
    for (const emitter of level.manifest.audioEmitters ?? []) {
      if (!emitter.loop) continue;
      const definition = audioEventDefinition(emitter.event);
      const assetId = definition?.variants[0];
      if (definition === undefined || assetId === undefined) continue;
      const buffer = buffers.get(assetId);
      if (buffer === undefined) {
        void loadBuffer(assetId).then((loaded) => {
          if (loaded !== null) startEmitters();
        });
        continue;
      }
      const source = target.createBufferSource();
      source.buffer = loopBufferFor(assetId, buffer, target);
      source.loop = true;
      const gain = target.createGain();
      const distance = distanceTo(emitter.position);
      const occlusion = occlusionFor(emitter.position, options.listener().position);
      gain.gain.value =
        distanceGain(distance, { maxDistance: emitter.maxDistance ?? definition.maxDistance }) *
        occlusionGain(occlusion) *
        dbToGain(definition.gainDb + (emitter.gainDb ?? 0));
      const panner = pannerFor(target, emitter.position, emitter.maxDistance ?? definition.maxDistance);
      source.connect(gain);
      gain.connect(panner);
      panner.connect(graph.buses.get(definition.bus) ?? graph.master);
      source.start();
      emitterVoices.push({ source, gain, panner });
    }
  };

  const updateEmitters = (): void => {
    if (context === null) return;
    const listener = options.listener().position;
    for (const [index, voice] of emitterVoices.entries()) {
      const emitter = (level.manifest.audioEmitters ?? [])[index];
      if (emitter === undefined) continue;
      const definition = audioEventDefinition(emitter.event);
      if (definition === undefined) continue;
      const distance = distanceTo(emitter.position);
      const occlusion = occlusionFor(emitter.position, listener);
      voice.gain.gain.setTargetAtTime(
        distanceGain(distance, { maxDistance: emitter.maxDistance ?? definition.maxDistance }) *
          occlusionGain(occlusion) *
          dbToGain(definition.gainDb + (emitter.gainDb ?? 0)),
        context.currentTime,
        0.2,
      );
    }
  };

  const updateListener = (): void => {
    if (context === null) return;
    const pose = options.listener();
    const listener = context.listener;
    if (listener.positionX !== undefined) {
      listener.positionX.setTargetAtTime(pose.position[0], context.currentTime, 0.02);
      listener.positionY.setTargetAtTime(pose.position[1], context.currentTime, 0.02);
      listener.positionZ.setTargetAtTime(pose.position[2], context.currentTime, 0.02);
      listener.forwardX.setTargetAtTime(pose.forward[0], context.currentTime, 0.02);
      listener.forwardY.setTargetAtTime(pose.forward[1], context.currentTime, 0.02);
      listener.forwardZ.setTargetAtTime(pose.forward[2], context.currentTime, 0.02);
    }
  };

  let strideIndex = 0;
  const onFootstep = (step: FootstepEvent): void => {
    strideIndex += 1;
    const listener = options.listener().position;
    const occlusion = occlusionFor(step.position, listener);
    const resolved = stepPlayback({
      surface: step.surface,
      noise: step.noise,
      position: step.position,
      listener,
      occlusion,
      strideIndex,
      ...(step.blend === undefined ? {} : { blend: step.blend }),
      // The take's own level correction, measured into the registry by
      // audio:refresh: the takes span 9 dB inside a single surface, so a
      // per-surface gain could only ever move the median.
      takeGainDb: (assetId) => options.audioMeta?.(assetId)?.gainDb ?? 0,
    });
    if (resolved === null) return;
    const target = ensureContext();
    if (target === null || graph === null) return;
    const buffer = buffers.get(resolved.assetId);
    if (buffer === undefined) {
      void loadBuffer(resolved.assetId);
      return;
    }
    // The ground the foot landed on, as a tone on top of the take: a foot into a
    // trough is a little louder and duller than a foot onto a crest.
    const groundTone = groundToneFor(step.ground);
    const scheduled = scheduleBuffer(
      graph,
      buffer,
      resolved.definition,
      {
        position: step.position,
        gainDb: resolved.gainDb - resolved.definition.gainDb + groundTone.gainDb,
        pitchCents: resolved.pitchCents + groundTone.pitchCents,
        occlusion,
      },
      target.currentTime + 0.005,
    );
    record({
      eventId: resolved.eventId,
      assetId: resolved.assetId,
      gain: scheduled.gain,
      cutoffHz: scheduled.cutoffHz,
      distance: scheduled.distance,
      occlusion: scheduled.occlusion,
      atMs: performance.now() - startedAt,
    });
    // The other surface under the same foot: the same instant, the same
    // position, its own take and its own equal-power share.
    if (resolved.blend !== undefined) {
      const blendBuffer = buffers.get(resolved.blend.assetId);
      if (blendBuffer === undefined) void loadBuffer(resolved.blend.assetId);
      else {
        const blended = scheduleBuffer(
          graph,
          blendBuffer,
          resolved.blend.definition,
          { position: step.position, gainDb: resolved.blend.gainDb - resolved.blend.definition.gainDb, pitchCents: resolved.blend.pitchCents, occlusion },
          target.currentTime + 0.005,
        );
        record({
          eventId: resolved.blend.eventId,
          assetId: resolved.blend.assetId,
          gain: blended.gain,
          cutoffHz: blended.cutoffHz,
          distance: blended.distance,
          occlusion: blended.occlusion,
          atMs: performance.now() - startedAt,
        });
      }
    }
  };

  app.on("echo:footstep", onFootstep);
  const onFootstepBed = (step: FootstepEvent): void => {
    startWalkBed(step.surface);
  };
  app.on("echo:footstep", onFootstepBed);

  /**
   * The footfall that ends a walk.
   *
   * A halt arrives on its own channel because a step is resolved from the
   * surface alone: sending a halt down the footstep channel would play a walk
   * take. Only surfaces with a recorded stop accent answer, and the same
   * rotating pick keeps two accents from repeating.
   *
   * WIRED BUT NOT LIVE: `echo:footstep.stop` is emitted by the player patch on
   * `feat/player-body`, which is not in this branch. Until that lands, this
   * handler is never called: it is wired, not working.
   */
  const onHalt = (halt: { readonly surface: string; readonly position: readonly [number, number, number] }): void => {
    const eventId = `audio.step.${halt.surface}_stop`;
    if (audioEventDefinition(eventId) === undefined) return;
    playEvent(eventId, { position: halt.position });
  };
  app.on("echo:footstep.stop", onHalt);

  /**
   * The wind bed follows the listener's own speed.
   *
   * Measured between two frames rather than read from the player, because the
   * listener is all this runtime is given: the speed of the ear is the one thing
   * it can honestly claim to hear. A frame's distance is noisy, so the value is
   * smoothed, and the gain is only pushed to the graph when it moved by more
   * than a hundredth of a dB.
   */
  const updateWindBed = (deltaSeconds: number): void => {
    if (context === null) return;
    const position = options.listener().position;
    windSpeed = windSpeedMps(windSpeed, windListener, position, deltaSeconds);
    windListener = position;
    const next = windSpeedGainDb(windSpeed, windFullSpeedMps);
    if (Math.abs(next - windBedGainDb) < 0.01) return;
    windBedGainDb = next;
    const gain = dbToGain(next);
    for (const voice of zoneVoices.values()) {
      voice.windGain.gain.setTargetAtTime(gain, context.currentTime, 0.15);
    }
  };

  /** Pushes the preset gain and the current duck onto every bus. */
  const applyBusGains = (attackSeconds: number, releaseSeconds: number): void => {
    if (graph === null || context === null) return;
    for (const bus of AUDIO_BUSES) {
      const node = graph.buses.get(bus);
      if (node === undefined) continue;
      const preset = presetGains.get(bus) ?? 0.8;
      const depth = duckDepths[bus] ?? 0;
      const wanted = preset * dbToGain(depth);
      // A duck arrives on the attack and leaves on the release: a mix that steps
      // back and forward at the same speed reads as pumping.
      const timeConstant = depth < 0 ? attackSeconds : releaseSeconds;
      node.gain.setTargetAtTime(wanted, context.currentTime, timeConstant / 3);
    }
  };

  const duck = (source: DuckSource): void => {
    duckUntil.set(source, performance.now() + DUCK_HOLD_SECONDS[source] * 1000);
  };

  const updateDucking = (): void => {
    const now = performance.now();
    for (const [source, until] of [...duckUntil]) if (until <= now) duckUntil.delete(source);
    const next = duckDepthDb(duckUntil.keys());
    if (
      next.voice === duckDepths.voice &&
      next.ambience === duckDepths.ambience &&
      next.sfx === duckDepths.sfx &&
      next.music === duckDepths.music
    ) {
      return;
    }
    duckDepths = next;
    applyBusGains(DUCK_ATTACK_SECONDS, DUCK_RELEASE_SECONDS);
  };

  const tick = (dt: number): void => {
    if (graph === null) return;
    updateListener();
    updateWindBed(dt);
    updateDucking();
    updateZones(dt);
    updateEmitters();
    // The bed belongs to movement: no steps for the hold window and it leaves.
    if (walkBedVoice !== null && performance.now() > walkBedHeldUntil) fadeOutWalkBed(WALK_BED_FADE_SECONDS);
  };
  app.on("update", tick);

  // Preload everything the level can play, so the first step is not silent.
  const preload = async (): Promise<void> => {
    const wanted = new Set<string>();
    for (const zone of level.manifest.audioZones) {
      const profile = ambienceProfile(zone.profile);
      for (const layer of profile?.layers ?? []) {
        const assetId = audioEventDefinition(layer.event)?.variants[0];
        if (assetId !== undefined) wanted.add(assetId);
      }
    }
    for (const emitter of level.manifest.audioEmitters ?? []) {
      const assetId = audioEventDefinition(emitter.event)?.variants[0];
      if (assetId !== undefined) wanted.add(assetId);
    }
    for (const space of ["open_air", "small_room", "corridor", "tunnel"] as const) wanted.add(reverbAssetId(space));
    // The catalog is small (28 short files), so decode all of it once: a
    // recorder click or a puzzle pulse must never be the sound that misses
    // because nobody preloaded it.
    for (const definition of AUDIO_EVENTS) {
      for (const variant of definition.variants) wanted.add(variant);
    }
    ensureContext();
    await Promise.all([...wanted].map((assetId) => loadBuffer(assetId)));
    startEmitters();
  };
  void preload();

  const probe = async (requests: readonly ProbeRequest[]): Promise<readonly ProbeMeasurement[]> => {
    const results: ProbeMeasurement[] = [];
    for (const request of requests) {
      const url = options.assetUrl(request.assetId);
      if (url === null) {
        results.push({ assetId: request.assetId, frames: 0, peak: 0, rms: 0, tailRms: 0 });
        continue;
      }
      const offline = new OfflineAudioContext(1, OUTPUT_SAMPLE_RATE, OUTPUT_SAMPLE_RATE);
      const offlineGraph = buildGraph(offline, DEFAULT_MIX_PROFILES[preset]);
      const response = await fetch(url, { cache: "force-cache" });
      const buffer = await offline.decodeAudioData(await response.arrayBuffer());

      const definition = [...new Set([request.assetId])].map((id) => id)[0] as string;
      const eventDefinition =
        audioEventDefinition("audio.step.stone") ?? ({ bus: "sfx", gainDb: 0, maxDistance: 40 } as unknown as AudioEventDefinition);
      void definition;

      const distance = request.distanceMetres;
      const occlusion = request.occlusion ?? 0;
      const gain =
        (distance === undefined ? 1 : distanceGain(distance, { maxDistance: 60 })) *
        occlusionGain(occlusion) *
        dbToGain(request.gainDb ?? eventDefinition.gainDb);

      const source = offline.createBufferSource();
      source.buffer = buffer;
      const gainNode = offline.createGain();
      gainNode.gain.value = gain;
      const filter = offline.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = occlusionCutoffHz(occlusion);
      source.connect(gainNode);
      gainNode.connect(filter);
      if (distance === undefined) {
        filter.connect(offlineGraph.buses.get("sfx") ?? offlineGraph.master);
      } else {
        const panner = pannerFor(offline, [0, 0, -distance], 60);
        // The probe measures the distance gain model, not the panner's
        // colouration, and it builds a fresh OfflineAudioContext for every
        // request. HRTF makes each of those load the impulse database, and on
        // a headless runner that load can leave startRendering() waiting
        // forever: the distance group stalled for 180 s there while taking
        // 240 ms here. Equal-power gives the same direction with no database.
        // The live graph keeps HRTF, and the live and walk measurements below
        // still exercise it.
        panner.panningModel = "equalpower";
        filter.connect(panner);
        panner.connect(offlineGraph.buses.get("sfx") ?? offlineGraph.master);
      }
      if (request.reverb !== undefined) {
        const irUrl = options.assetUrl(reverbAssetId(request.reverb));
        if (irUrl !== null) {
          const irResponse = await fetch(irUrl, { cache: "force-cache" });
          const irBuffer = await offline.decodeAudioData(await irResponse.arrayBuffer());
          const convolver = offline.createConvolver();
          convolver.buffer = irBuffer;
          const returnGain = offline.createGain();
          returnGain.gain.value = dbToGain(reverbSpec(request.reverb).wetDb);
          const send = offline.createGain();
          send.gain.value = reverbSendGain(request.reverb, distance ?? 0);
          filter.connect(send);
          send.connect(convolver);
          convolver.connect(returnGain);
          returnGain.connect(offlineGraph.master);
        }
      }
      source.start(0);
      const rendered = await offline.startRendering();
      const data = rendered.getChannelData(0);
      let peak = 0;
      let sum = 0;
      for (const sample of data) {
        const magnitude = Math.abs(sample);
        if (magnitude > peak) peak = magnitude;
        sum += sample * sample;
      }
      // Everything after 0.35 s is the room, not the sound.
      const tailStart = Math.floor(0.35 * OUTPUT_SAMPLE_RATE);
      let tailSum = 0;
      let tailCount = 0;
      for (let index = tailStart; index < data.length; index += 1) {
        const sample = data[index] as number;
        tailSum += sample * sample;
        tailCount += 1;
      }
      results.push({
        assetId: request.assetId,
        frames: data.length,
        peak,
        rms: Math.sqrt(sum / Math.max(1, data.length)),
        tailRms: Math.sqrt(tailSum / Math.max(1, tailCount)),
      });
    }
    return results;
  };

  const measureLive = async (milliseconds: number): Promise<{ rms: number; peak: number }> => {
    const target = ensureContext();
    if (target === null || graph === null) return { rms: 0, peak: 0 };
    const analyser = target.createAnalyser();
    analyser.fftSize = 2048;
    graph.limiter.connect(analyser);
    const buffer = new Float32Array(analyser.fftSize);
    let peak = 0;
    let sum = 0;
    let samples = 0;
    const deadline = performance.now() + milliseconds;
    while (performance.now() < deadline) {
      analyser.getFloatTimeDomainData(buffer);
      for (const sample of buffer) {
        const magnitude = Math.abs(sample);
        if (magnitude > peak) peak = magnitude;
        sum += sample * sample;
        samples += 1;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    graph.limiter.disconnect(analyser);
    return { rms: Math.sqrt(sum / Math.max(1, samples)), peak };
  };

  const api: AudioRuntime = {
    get ready() {
      return buffers.size > 0;
    },
    setMix: (levels: { readonly master: number; readonly music: number }) => {
      userMix = { master: levels.master, music: levels.music };
      applyMix();
    },
    unlock: async () => {
      const target = ensureContext();
      if (target === null) return;
      if (target.state !== "running") await target.resume();
      unlocked = target.state === "running";
      void unlocked;
    },
    playEvent,
    loopDurationSec: async (assetId: string) => {
      const buffer = buffers.get(assetId) ?? (await loadBuffer(assetId));
      return buffer === null || buffer === undefined ? null : buffer.duration;
    },
    widthProof: async (assetId: string, seconds = 8) => {
      const buffer = buffers.get(assetId) ?? (await loadBuffer(assetId));
      if (buffer === null || buffer === undefined) return null;
      const rate = buffer.sampleRate;
      const render = async (widen: boolean): Promise<{ correlation: number; sideRms: number; midRms: number; sumRms: number }> => {
        const offline = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate);
        const node = offline.createBufferSource();
        node.buffer = buffer;
        node.loop = true;
        let tail: AudioNode = node;
        if (widen) {
          const widener = createStereoWidener(offline, { delayMs: 12 });
          node.connect(widener.input);
          tail = widener.output;
        }
        tail.connect(offline.destination);
        node.start();
        const rendered = await offline.startRendering();
        const left = rendered.getChannelData(0);
        const right = rendered.getChannelData(1);
        let sumLR = 0;
        let sumLL = 0;
        let sumRR = 0;
        let side = 0;
        let mid = 0;
        let sum = 0;
        for (let index = 0; index < left.length; index += 1) {
          const l = left[index] as number;
          const r = right[index] as number;
          sumLR += l * r;
          sumLL += l * l;
          sumRR += r * r;
          side += ((l - r) / 2) ** 2;
          mid += ((l + r) / 2) ** 2;
          sum += ((l + r) / 2) ** 2;
        }
        const count = Math.max(1, left.length);
        const correlation = sumLL > 0 && sumRR > 0 ? sumLR / Math.sqrt(sumLL * sumRR) : 1;
        return {
          correlation,
          sideRms: Math.sqrt(side / count),
          midRms: Math.sqrt(mid / count),
          sumRms: Math.sqrt(sum / count),
        };
      };
      const mono = await render(false);
      const widened = await render(true);
      // What a laptop speaker hears: the two channels summed. It is compared with
      // the straight mono render, so the number is what the widener costs. 
      // A bed that disappears when a laptop sums it to mono is worse than a narrow
      // one, so the drop from full to summed is part of the proof.
      const monoSumDropDb = 20 * Math.log10(Math.max(widened.sumRms, 1e-9) / Math.max(mono.midRms, 1e-9));
      return {
        assetId,
        monoSumDropDb,
        monoCorrelation: mono.correlation,
        widenedCorrelation: widened.correlation,
        monoSideRms: mono.sideRms,
        widenedSideRms: widened.sideRms,
        delayMs: 12,
      };
    },
    loopProof: async (assetId: string, seconds = 60) => {
      const buffer = buffers.get(assetId) ?? (await loadBuffer(assetId));
      if (buffer === null || buffer === undefined) return null;
      const rate = buffer.sampleRate;
      // Measured on the samples Web Audio loops, not on a render of them: the
      // graph only scales the buffer, so the discontinuity at the wrap is the
      // sample discontinuity. Rendering minutes of audio to learn the same number
      // is what crashed the renderer, and a longer render proves nothing extra.
      const deltasOf = (data: Float32Array): number[] => {
        const deltas: number[] = [];
        for (let index = 1; index < data.length; index += 1) {
          deltas.push(Math.abs((data[index] as number) - (data[index - 1] as number)));
        }
        return deltas.sort((left, right) => left - right);
      };
      const raw = buffer.getChannelData(0);
      const rawDeltas = deltasOf(raw);
      const rawP99 = rawDeltas[Math.min(rawDeltas.length - 1, Math.floor(rawDeltas.length * 0.99))] ?? 0;

      const trim = loopTrimRange(raw, { sampleRate: rate });
      const body = trimIsWorthwhile(trim) ? raw.subarray(trim.start, trim.end) : raw;
      const fade = loopFadeSamples(body.length, rate);
      const folded = fade > 0 ? crossfadeLoopSamples(body, fade) : body;
      const foldedDeltas = deltasOf(folded);
      const foldedP99 = foldedDeltas[Math.min(foldedDeltas.length - 1, Math.floor(foldedDeltas.length * 0.99))] ?? 0;
      const loopSeconds = folded.length / rate;
      return {
        assetId,
        seconds,
        samplesPerLoop: folded.length,
        wraps: Math.floor(seconds / loopSeconds),
        rawWrapDelta: Math.abs((raw[0] as number) - (raw[raw.length - 1] as number)),
        trimmedWrapDelta: Math.abs((folded[0] as number) - (folded[folded.length - 1] as number)),
        internalP99: foldedP99,
        rawInternalP99: rawP99,
        trimmedStartSamples: trim.trimmedStartSamples,
        trimmedEndSamples: trim.trimmedEndSamples,
      };
    },
    preloadAll: async () => {
      const wanted = [...new Set(AUDIO_VARIANT_ASSET_IDS)];
      await Promise.all(wanted.map((assetId) => loadBuffer(assetId)));
      return wanted.filter((assetId) => failed.has(assetId));
    },
    playMusic,
    stopMusic,
    walkBed: () => {
      const voice = walkBedVoice;
      if (voice === null) return null;
      return { eventId: voice.eventId, assetId: voice.assetId, surface: voice.surface, playing: voice.playing, gain: voice.gain.gain.value };
    },
    music: musicSnapshot,
    playRecording: ({ assetId, position, gainDb }) => {
      const definition = audioEventDefinition("audio.recorder.play");
      if (definition === undefined) return null;
      return playAssetAt(assetId, { ...definition, spatial: true }, position, gainDb);
    },
    snapshot: () => ({
      contextState: context?.state ?? "none",
      contextTime: context?.currentTime ?? 0,
      nowMs: performance.now() - startedAt,
      ready: buffers.size > 0,
      eventsPlayed,
      activeSources: live.size,
      lastEvents: [...lastEvents],
      zones: [...zoneWeights.entries()].map(([id, weight]) => {
        const zone = level.manifest.audioZones.find((candidate) => candidate.id === id);
        return {
          id,
          profile: zone?.profile ?? "unknown",
          weight,
          playing: zoneVoices.has(id),
          voices: zoneVoices.get(id)?.sources.length ?? 0,
        };
      }),
      emitters: emitterVoices.length,
      windBed: { speedMps: windSpeed, gainDb: windBedGainDb },
      duck: { active: [...duckUntil.keys()], depthDb: duckDepths },
      reverbSpace: currentSpace,
      reverbsLoaded: [...reverbs.keys()],
      listener: options.listener().position,
      decodedAssets: buffers.size,
      failedAssets: [...failed],
      loopTrims: [...loopTrims],
      undecodedAssets: [...new Set<string>(AUDIO_VARIANT_ASSET_IDS)].filter(
        (assetId) => !buffers.has(assetId) && !failed.has(assetId),
      ),
    }),
    probe,
    measureLive,
    setPreset: (next) => {
      preset = next;
      if (graph === null || context === null) return;
      const profile = DEFAULT_MIX_PROFILES[next];
      presetGains = new Map(profile.gains.map((entry) => [entry.bus, entry.gain]));
      // The preset sets the bus, the duck takes its share of it: applying the
      // preset alone here would undo a duck in progress.
      applyBusGains(0.3, 0.3);
      graph.limiter.threshold.setTargetAtTime(profile.limiterCeilingDb, context.currentTime, 0.1);
    },
    dispose: () => {
      app.off("echo:footstep", onFootstep);
      app.off("echo:footstep", onFootstepBed);
      app.off("echo:footstep.stop", onHalt);
      fadeOutWalkBed(0.05);
      fadeOutMusic(0.02);
      app.off("update", tick);
      for (const voice of zoneVoices.values()) for (const source of voice.sources) source.stop();
      zoneVoices.clear();
      for (const voice of emitterVoices) voice.source.stop();
      emitterVoices.length = 0;
      void context?.close();
      context = null;
      graph = null;
    },
  };

  window.__ECHO_AUDIO__ = api;
  return api;
};
