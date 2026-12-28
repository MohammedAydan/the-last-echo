/**
 * Generates the project-original audio set into assets/runtime/audio/.
 *
 * These files exist so the audio runtime can be built and verified before any
 * licensed recording lands: they are synthesised here, owned by the project,
 * and registered with licenseRecordId "project-original". A licensed replacement
 * swaps the file and the registry row; no code changes.
 *
 * Deterministic: same seeds, same bytes, so a re-run does not churn the repo.
 *
 * Run: pnpm generate:audio
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const OUT_DIR = resolve(REPO_ROOT, "assets/runtime/audio");

const clamp = (value: number): number => (value < -1 ? -1 : value > 1 ? 1 : value);

/** 16-bit PCM WAV, one Float32Array per channel. */
const writeWav = (name: string, channels: readonly Float32Array[], sampleRate: number): void => {
  const frameCount = channels[0]?.length ?? 0;
  const channelCount = channels.length;
  const bytesPerSample = 2;
  const dataBytes = frameCount * channelCount * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataBytes);

  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(channelCount, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channelCount * bytesPerSample, 28);
  buffer.writeUInt16LE(channelCount * bytesPerSample, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(dataBytes, 40);

  let offset = 44;
  for (let frame = 0; frame < frameCount; frame += 1) {
    for (let channel = 0; channel < channelCount; channel += 1) {
      const sample = clamp((channels[channel] as Float32Array)[frame] as number);
      buffer.writeInt16LE(Math.round(sample * 32767), offset);
      offset += 2;
    }
  }
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(resolve(OUT_DIR, name), buffer);
};

/** xorshift32: deterministic noise without a dependency. */
const makeNoise = (seed: number): (() => number) => {
  let state = seed | 0 || 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) / 0xffffffff) * 2 - 1;
  };
};

const onePoleLowpass = (cutoffHz: number, sampleRate: number): ((value: number) => number) => {
  const alpha = 1 - Math.exp((-2 * Math.PI * cutoffHz) / sampleRate);
  let state = 0;
  return (value: number) => {
    state += alpha * (value - state);
    return state;
  };
};

const onePoleHighpass = (cutoffHz: number, sampleRate: number): ((value: number) => number) => {
  const alpha = 1 - Math.exp((-2 * Math.PI * cutoffHz) / sampleRate);
  let state = 0;
  return (value: number) => {
    state += alpha * (value - state);
    return value - state;
  };
};

const decayEnvelope = (seconds: number, decay: number): ((t: number) => number) => {
  return (t: number) => (t < 0 || t > seconds ? 0 : Math.exp(-t / decay));
};

const attackDecay = (t: number, attack: number, decay: number): number => {
  if (t < 0) return 0;
  if (t < attack) return t / attack;
  return Math.exp(-(t - attack) / decay);
};

const normalise = (samples: Float32Array, peak = 0.9): void => {
  let max = 0;
  for (const sample of samples) max = Math.max(max, Math.abs(sample));
  if (max <= 0) return;
  const gain = peak / max;
  for (let index = 0; index < samples.length; index += 1) samples[index] = (samples[index] as number) * gain;
};

interface Voice {
  readonly seconds: number;
  readonly sampleRate: number;
  readonly render: (t: number, index: number) => number;
}

const render = (voice: Voice): Float32Array => {
  const frames = Math.ceil(voice.seconds * voice.sampleRate);
  const out = new Float32Array(frames);
  for (let index = 0; index < frames; index += 1) {
    out[index] = voice.render(index / voice.sampleRate, index);
  }
  return out;
};

/** Footstep: a noise transient shaped per surface, with a low thump underneath. */
const footstep = (options: {
  readonly seed: number;
  readonly sampleRate: number;
  readonly seconds: number;
  readonly bandLow: number;
  readonly bandHigh: number;
  readonly decay: number;
  readonly thumpHz: number;
  readonly thumpGain: number;
}): Float32Array => {
  const noise = makeNoise(options.seed);
  const low = onePoleLowpass(options.bandHigh, options.sampleRate);
  const high = onePoleHighpass(options.bandLow, options.sampleRate);
  const env = decayEnvelope(options.seconds, options.decay);
  const out = render({
    seconds: options.seconds,
    sampleRate: options.sampleRate,
    render: (t) => {
      const shaped = high(low(noise()));
      const body = Math.sin(2 * Math.PI * options.thumpHz * t) * options.thumpGain;
      return (shaped + body) * env(t);
    },
  });
  normalise(out, 0.85);
  return out;
};

/** Metallic ring: inharmonic partials, which is what makes metal read as metal. */
const metalRing = (seed: number, sampleRate: number, seconds: number): Float32Array => {
  const noise = makeNoise(seed);
  const click = decayEnvelope(0.03, 0.006);
  const partials = [
    { hz: 1780, gain: 0.55, decay: 0.22 },
    { hz: 2640, gain: 0.35, decay: 0.16 },
    { hz: 4110, gain: 0.22, decay: 0.1 },
    { hz: 5930, gain: 0.12, decay: 0.07 },
  ];
  const out = render({
    seconds,
    sampleRate,
    render: (t) => {
      let value = noise() * click(t) * 0.6;
      for (const partial of partials) {
        value += Math.sin(2 * Math.PI * partial.hz * t) * partial.gain * Math.exp(-t / partial.decay);
      }
      return value;
    },
  });
  normalise(out, 0.8);
  return out;
};

/** Seamless loop: render length + tail, then fold the tail back over the head. */
const foldLoop = (samples: Float32Array, sampleRate: number, fadeSeconds = 0.5): Float32Array => {
  const fadeFrames = Math.floor(fadeSeconds * sampleRate);
  const length = samples.length - fadeFrames;
  const out = new Float32Array(length);
  out.set(samples.subarray(0, length));
  for (let index = 0; index < fadeFrames; index += 1) {
    const weight = index / fadeFrames;
    const head = out[index] as number;
    const tail = samples[length + index] as number;
    out[index] = head * weight + tail * (1 - weight);
  }
  return out;
};

const windBed = (seed: number, sampleRate: number, seconds: number): Float32Array[] => {
  const channels: Float32Array[] = [];
  for (let channel = 0; channel < 2; channel += 1) {
    const noise = makeNoise(seed + channel * 977);
    const low = onePoleLowpass(2400, sampleRate);
    const high = onePoleHighpass(180, sampleRate);
    const gustA = onePoleLowpass(0.4, sampleRate);
    const gustB = onePoleLowpass(0.15, sampleRate);
    const raw = render({
      seconds: seconds + 0.5,
      sampleRate,
      render: (t) => {
        const gust = 0.55 + 0.45 * Math.sin(2 * Math.PI * 0.11 * t + channel) * gustB(1);
        const swirl = 0.7 + 0.3 * gustA(Math.sin(2 * Math.PI * 0.07 * t));
        return high(low(noise())) * gust * swirl;
      },
    });
    normalise(raw, 0.7);
    channels.push(foldLoop(raw, sampleRate));
  }
  return channels;
};

const generatorBed = (seed: number, sampleRate: number, seconds: number): Float32Array[] => {
  const noise = makeNoise(seed);
  const low = onePoleLowpass(900, sampleRate);
  const hum = render({
    seconds: seconds + 0.5,
    sampleRate,
    render: (t) => {
      const fundamental = Math.sin(2 * Math.PI * 55 * t) * 0.5;
      const second = Math.sin(2 * Math.PI * 110 * t) * 0.22;
      const third = Math.sin(2 * Math.PI * 165 * t) * 0.1;
      const rattle = low(noise()) * 0.18 * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3.1 * t));
      return fundamental + second + third + rattle;
    },
  });
  normalise(hum, 0.55);
  const mono = foldLoop(hum, sampleRate);
  return [mono, mono.slice()];
};

const roomTone = (seed: number, sampleRate: number, seconds: number): Float32Array[] => {
  const channels: Float32Array[] = [];
  for (let channel = 0; channel < 2; channel += 1) {
    const noise = makeNoise(seed + channel * 311);
    const low = onePoleLowpass(600, sampleRate);
    const raw = render({
      seconds: seconds + 0.5,
      sampleRate,
      render: (t) => low(noise()) * 0.6 + Math.sin(2 * Math.PI * 118 * t) * 0.02,
    });
    normalise(raw, 0.32);
    channels.push(foldLoop(raw, sampleRate));
  }
  return channels;
};

const tunnelBed = (seed: number, sampleRate: number, seconds: number): Float32Array[] => {
  const channels = roomTone(seed, sampleRate, seconds);
  const drips = [1.1, 2.7, 4.35, 5.8];
  for (const [channel, samples] of channels.entries()) {
    for (const [index, at] of drips.entries()) {
      const hz = 1200 + index * 130 + channel * 40;
      const start = Math.floor(at * sampleRate);
      for (let frame = 0; frame < sampleRate * 0.35 && start + frame < samples.length; frame += 1) {
        const t = frame / sampleRate;
        const value = Math.sin(2 * Math.PI * hz * t) * Math.exp(-t / 0.05) * 0.5;
        samples[start + frame] = (samples[start + frame] as number) + value;
      }
    }
  }
  return channels;
};

const mono = (samples: Float32Array): Float32Array[] => [samples];

/**
 * Impulse response for a convolver: a burst of noise whose tail decays
 * exponentially and dulls as it goes, with silence in front for the pre-delay.
 * Not a measured room, but it has the two things the ear needs: a tail length
 * and a damping curve, and both are ours.
 */
const impulseResponse = (options: {
  readonly seed: number;
  readonly sampleRate: number;
  readonly decaySeconds: number;
  readonly predelayMs: number;
  readonly dampingHz: number;
}): Float32Array[] => {
  const channels: Float32Array[] = [];
  const frames = Math.floor(options.decaySeconds * options.sampleRate);
  const predelayFrames = Math.floor((options.predelayMs / 1000) * options.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const noise = makeNoise(options.seed + channel * 7919);
    const lowpass = onePoleLowpass(options.dampingHz, options.sampleRate);
    const out = new Float32Array(predelayFrames + frames);
    for (let index = 0; index < frames; index += 1) {
      const t = index / options.sampleRate;
      const envelope = Math.exp((-6.9 * t) / options.decaySeconds);
      out[predelayFrames + index] = lowpass(noise()) * envelope;
    }
    normalise(out, 0.6);
    channels.push(out);
  }
  return channels;
};

/** A street at night: traffic two blocks away, air, and nothing close. */
const streetBed = (seed: number, sampleRate: number, seconds: number): Float32Array[] => {
  const channels: Float32Array[] = [];
  for (let channel = 0; channel < 2; channel += 1) {
    const noise = makeNoise(seed + channel * 449);
    const rumble = onePoleLowpass(220, sampleRate);
    const air = onePoleLowpass(5200, sampleRate);
    const swell = onePoleLowpass(0.09, sampleRate);
    const raw = render({
      seconds: seconds + 0.5,
      sampleRate,
      render: (t) => {
        const traffic = rumble(noise()) * (0.55 + 0.45 * Math.sin(2 * Math.PI * 0.031 * t + channel * 1.7));
        const breath = air(noise()) * 0.25 * swell(1);
        return traffic + breath;
      },
    });
    normalise(raw, 0.6);
    channels.push(foldLoop(raw, sampleRate));
  }
  return channels;
};

const distantHorn = (sampleRate: number, seconds: number): Float32Array => {
  const out = render({
    seconds,
    sampleRate,
    render: (t) => {
      const env = attackDecay(t, 0.05, 0.45);
      const tone = Math.sin(2 * Math.PI * 392 * t) * 0.5 + Math.sin(2 * Math.PI * 466 * t) * 0.35;
      const distance = onePoleLowpass(900, sampleRate);
      return distance(tone) * env * 0.8;
    },
  });
  normalise(out, 0.5);
  return out;
};

const main = (): void => {
  const out: { name: string; channels: Float32Array[]; sampleRate: number }[] = [];

  // Footsteps, three takes each where the surface is common.
  const sand = { sampleRate: 22050, seconds: 0.28, bandLow: 300, bandHigh: 2600, decay: 0.06, thumpHz: 90, thumpGain: 0.25 };
  for (let take = 1; take <= 3; take += 1) {
    out.push({ name: `footstep_sand_v${take}.wav`, channels: mono(footstep({ ...sand, seed: 1000 + take })), sampleRate: sand.sampleRate });
  }
  const stone = { sampleRate: 22050, seconds: 0.24, bandLow: 900, bandHigh: 6200, decay: 0.035, thumpHz: 130, thumpGain: 0.3 };
  for (let take = 1; take <= 3; take += 1) {
    out.push({ name: `footstep_stone_v${take}.wav`, channels: mono(footstep({ ...stone, seed: 2000 + take })), sampleRate: stone.sampleRate });
  }
  const wood = { sampleRate: 22050, seconds: 0.3, bandLow: 200, bandHigh: 1800, decay: 0.07, thumpHz: 150, thumpGain: 0.45 };
  for (let take = 1; take <= 2; take += 1) {
    out.push({ name: `footstep_wood_v${take}.wav`, channels: mono(footstep({ ...wood, seed: 3000 + take })), sampleRate: wood.sampleRate });
  }
  for (let take = 1; take <= 2; take += 1) {
    out.push({ name: `footstep_metal_v${take}.wav`, channels: mono(metalRing(4000 + take, 22050, 0.4)), sampleRate: 22050 });
  }
  const water = { sampleRate: 22050, seconds: 0.42, bandLow: 500, bandHigh: 5200, decay: 0.11, thumpHz: 70, thumpGain: 0.1 };
  for (let take = 1; take <= 2; take += 1) {
    out.push({ name: `footstep_water_v${take}.wav`, channels: mono(footstep({ ...water, seed: 5000 + take })), sampleRate: water.sampleRate });
  }

  // Recorder mechanics.
  for (let take = 1; take <= 2; take += 1) {
    const noise = makeNoise(6000 + take);
    const click = render({
      seconds: 0.09,
      sampleRate: 22050,
      render: (t) => (noise() * 0.7 + Math.sin(2 * Math.PI * 1900 * t) * 0.5) * attackDecay(t, 0.001, 0.012),
    });
    normalise(click, 0.75);
    out.push({ name: `recorder_click_v${take}.wav`, channels: mono(click), sampleRate: 22050 });
  }
  out.push({
    name: "recorder_arm_v1.wav",
    sampleRate: 22050,
    channels: mono(
      render({
        seconds: 0.18,
        sampleRate: 22050,
        render: (t) => Math.sin(2 * Math.PI * (1150 + 2400 * t) * t) * attackDecay(t, 0.01, 0.07) * 0.7,
      }),
    ),
  });
  out.push({
    name: "recorder_filter_v1.wav",
    sampleRate: 22050,
    channels: mono(
      render({
        seconds: 0.11,
        sampleRate: 22050,
        render: (t) => (makeNoise(7001)() * 0.5 + Math.sin(2 * Math.PI * 820 * t) * 0.4) * attackDecay(t, 0.002, 0.02),
      }),
    ),
  });
  out.push({
    name: "recorder_play_v1.wav",
    sampleRate: 22050,
    channels: mono(
      render({
        seconds: 0.55,
        sampleRate: 22050,
        render: (t) => {
          const motor = Math.sin(2 * Math.PI * 48 * t) * 0.25 + Math.sin(2 * Math.PI * 96 * t) * 0.12;
          const tape = makeNoise(7100)() * 0.25 * Math.exp(-t / 0.2);
          const engage = Math.exp(-Math.pow((t - 0.02) / 0.008, 2)) * 0.6;
          return (motor + tape) * attackDecay(t, 0.005, 0.25) + engage;
        },
      }),
    ),
  });

  // Puzzle material.
  out.push({
    name: "puzzle_pulse_v1.wav",
    sampleRate: 32000,
    channels: mono(
      render({
        seconds: 0.6,
        sampleRate: 32000,
        render: (t) => (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 330 * t) * 0.4) * attackDecay(t, 0.004, 0.09),
      }),
    ),
  });
  out.push({
    name: "puzzle_strike_stone_v1.wav",
    sampleRate: 32000,
    channels: mono(
      render({
        seconds: 0.7,
        sampleRate: 32000,
        render: (t) => {
          const tone = Math.sin(2 * Math.PI * 320 * t) * Math.exp(-t / 0.12);
          const noise = makeNoise(8001)() * Math.exp(-t / 0.02) * 0.5;
          return tone + noise;
        },
      }),
    ),
  });
  out.push({ name: "puzzle_strike_metal_v1.wav", sampleRate: 32000, channels: mono(metalRing(8101, 32000, 1.2)) });
  out.push({
    name: "puzzle_strike_clay_v1.wav",
    sampleRate: 32000,
    channels: mono(
      render({
        seconds: 0.5,
        sampleRate: 32000,
        render: (t) => {
          const tone = Math.sin(2 * Math.PI * 430 * t) * Math.exp(-t / 0.05);
          const wobble = Math.sin(2 * Math.PI * 7 * t) * 0.25;
          const noise = makeNoise(8201)() * Math.exp(-t / 0.015) * 0.6;
          return (tone + noise) * (1 + wobble);
        },
      }),
    ),
  });
  out.push({
    name: "puzzle_gate_v1.wav",
    sampleRate: 32000,
    channels: mono(
      render({
        seconds: 1.8,
        sampleRate: 32000,
        render: (t) => {
          const low = onePoleLowpass(140, 32000)(makeNoise(8301)());
          return (low * 1.6 + Math.sin(2 * Math.PI * 42 * t) * 0.3) * attackDecay(t, 0.08, 0.5);
        },
      }),
    ),
  });

  // Ambience beds.
  out.push({ name: "ambience_wind_open_v1.wav", channels: windBed(9001, 16000, 8), sampleRate: 16000 });
  out.push({ name: "ambience_generator_v1.wav", channels: generatorBed(9101, 16000, 6), sampleRate: 16000 });
  out.push({ name: "ambience_room_tone_v1.wav", channels: roomTone(9201, 16000, 6), sampleRate: 16000 });
  out.push({ name: "ambience_tunnel_v1.wav", channels: tunnelBed(9301, 16000, 6), sampleRate: 16000 });
  const camp = windBed(9401, 16000, 8);
  for (const channel of camp) {
    for (let frame = 0; frame < channel.length; frame += 1) {
      const t = frame / 16000;
      channel[frame] = (channel[frame] as number) * 0.5 + Math.sin(2 * Math.PI * 55 * t) * 0.03;
    }
  }
  out.push({ name: "ambience_camp_v1.wav", channels: camp, sampleRate: 16000 });

  // Street and reverb impulses.
  out.push({ name: "ambience_street_night_v1.wav", channels: streetBed(9501, 16000, 8), sampleRate: 16000 });
  out.push({ name: "ambience_distant_horn_v1.wav", channels: mono(distantHorn(32000, 1.6)), sampleRate: 32000 });
  out.push({
    name: "reverb_open_air_v1.wav",
    channels: impulseResponse({ seed: 9601, sampleRate: 32000, decaySeconds: 0.7, predelayMs: 12, dampingHz: 6000 }),
    sampleRate: 32000,
  });
  out.push({
    name: "reverb_small_room_v1.wav",
    channels: impulseResponse({ seed: 9701, sampleRate: 32000, decaySeconds: 1.1, predelayMs: 8, dampingHz: 4200 }),
    sampleRate: 32000,
  });
  out.push({
    name: "reverb_corridor_v1.wav",
    channels: impulseResponse({ seed: 9801, sampleRate: 32000, decaySeconds: 2.1, predelayMs: 18, dampingHz: 3200 }),
    sampleRate: 32000,
  });
  out.push({
    name: "reverb_tunnel_v1.wav",
    channels: impulseResponse({ seed: 9901, sampleRate: 32000, decaySeconds: 3.2, predelayMs: 26, dampingHz: 2400 }),
    sampleRate: 32000,
  });

  out.push({
    name: "ui_tick_v1.wav",
    sampleRate: 22050,
    channels: mono(
      render({ seconds: 0.05, sampleRate: 22050, render: (t) => Math.sin(2 * Math.PI * 2400 * t) * attackDecay(t, 0.001, 0.006) * 0.6 }),
    ),
  });

  for (const entry of out) writeWav(entry.name, entry.channels, entry.sampleRate);
  const bytes = out.reduce((total, entry) => total + entry.channels[0]!.length * entry.channels.length * 2 + 44, 0);
  console.log(`wrote ${out.length} files, ${(bytes / 1024).toFixed(0)} KiB, to assets/runtime/audio/`);
};

main();
