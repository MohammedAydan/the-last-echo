/**
 * Music direction: which cue plays, and when.
 *
 * The story bible forbids constant music, so this is not a playlist. A level
 * names one theme; the cue library is triggered by beats the player causes
 * (a first discovery, nightfall, a big reveal) or by staying somewhere long
 * enough that the place itself asks for a bed. One voice at a time: a cue
 * replaces what is playing and hands back to the theme when it is done.
 */
import type { AudioEventId } from "@echo/shared-contracts";

const cue = (id: string): AudioEventId => id as AudioEventId;

export const MUSIC_CUES = {
  /** The level theme. The only cue the level itself starts, and the only loop it leaves running. */
  level: cue("audio.music.desert_loop"),
  /** The first thing found in the trench: a short, uncomfortable theme, once. */
  discovery: cue("audio.music.tension_theme"),
  /** The light changes and the desert becomes a different place. */
  night: cue("audio.music.night_temple"),
  /** Under a long dig, when nothing else is speaking. */
  trench: cue("audio.music.watch_the_sand"),
  /** Temple entry and the big reveals only, never as background. */
  bigBeat: cue("audio.music.desert_sanctuary"),
} as const satisfies Record<string, AudioEventId>;

export type MusicCueName = keyof typeof MUSIC_CUES;

/** Seconds in the trench before the bed is allowed, so it marks a long dig rather than a visit. */
export const TRENCH_BED_DELAY_SECONDS = 12;

export interface MusicState {
  /** What should be playing right now, or null for silence. */
  readonly cue: AudioEventId | null;
  readonly name: MusicCueName | null;
  readonly loop: boolean;
  /** Why this cue and not another; the snapshot exposes it for checks and debugging. */
  readonly reason: string;
}

interface OneShot {
  readonly name: MusicCueName;
  /** The runtime owns the clock: the buffer's own end is the only honest end time. */
  active: boolean;
}

export class MusicDirector {
  #theme = false;
  #oneShot: OneShot | null = null;
  /** Beats that arrived while a cue was playing: queued, never stacked. */
  #queue: MusicCueName[] = [];
  #trenchActive = false;
  #trenchHeld = 0;
  #night = false;
  #bigBeats = 0;

  /** The level is live: the theme starts. */
  enterLevel(): void {
    this.#theme = true;
  }

  #beat(name: MusicCueName): boolean {
    if (this.#oneShot === null) {
      this.#oneShot = { name, active: true };
      return true;
    }
    // A cue is already speaking: the beat waits its turn instead of being lost.
    if (this.#queue.includes(name)) return false;
    this.#queue.push(name);
    return true;
  }

  /** The first discovery in the trench interrupts the theme, once. */
  firstDiscovery(): boolean {
    if (this.#oneShot?.name === "discovery" || this.#queue.includes("discovery")) return false;
    return this.#beat("discovery");
  }

  /** Nightfall: a single cue, then back to the theme. */
  nightfall(): boolean {
    if (this.#night) return false;
    this.#night = true;
    return this.#beat("night");
  }

  /** Temple entry and other large reveals. */
  bigBeat(): boolean {
    this.#bigBeats += 1;
    return this.#beat("bigBeat");
  }

  /** The runtime reports the cue's buffer ended: the next beat, or the theme. */
  oneShotFinished(): void {
    const next = this.#queue.shift();
    this.#oneShot = next === undefined ? null : { name: next, active: true };
  }

  setTrench(active: boolean): void {
    this.#trenchActive = active;
    if (!active) this.#trenchHeld = 0;
  }

  update(deltaSeconds: number): MusicState {
    if (this.#trenchActive) this.#trenchHeld += Math.max(0, deltaSeconds);
    else this.#trenchHeld = 0;

    if (this.#oneShot !== null) {
      return { cue: MUSIC_CUES[this.#oneShot.name], name: this.#oneShot.name, loop: false, reason: "one-shot beat" };
    }
    if (this.#trenchActive && this.#trenchHeld >= TRENCH_BED_DELAY_SECONDS) {
      return { cue: MUSIC_CUES.trench, name: "trench", loop: true, reason: "long dig, nothing else playing" };
    }
    if (this.#theme) {
      return { cue: MUSIC_CUES.level, name: "level", loop: true, reason: "level theme" };
    }
    return { cue: null, name: null, loop: false, reason: "nothing has asked for music" };
  }

  snapshot(): MusicState & { readonly night: boolean; readonly bigBeats: number; readonly trenchHeld: number } {
    return { ...this.update(0), night: this.#night, bigBeats: this.#bigBeats, trenchHeld: this.#trenchHeld };
  }
}
