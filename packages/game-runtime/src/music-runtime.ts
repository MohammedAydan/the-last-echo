/**
 * Music direction wired to the game.
 *
 * The director (packages/audio-system/src/music-cues.ts) decides what should be
 * playing; this holds the one voice that plays it and connects the beats the
 * player causes. A cue is never layered: a new one fades the old one out.
 */
import { MusicDirector } from "@echo/audio-system";
import { INTERACTION_RAN_EVENT } from "@echo/shared-contracts";
import type { Application } from "playcanvas";
import type { AudioRuntime } from "./audio-runtime.js";

/** Interactions that mean the player has reached the trench and found something in it. */
const TRENCH_INTERACTIONS: ReadonlySet<string> = new Set([
  "puzzle_wall_calibration",
  "puzzle_three_vessels",
  "puzzle_decoy_gate",
]);

/** The ambience profile of a trench, so a long dig is measured where it happens. */
const TRENCH_PROFILE = "dig_trench";

export interface MusicRuntimeSnapshot {
  readonly cue: string | null;
  readonly name: string | null;
  readonly loop: boolean;
  readonly reason: string;
  readonly playing: boolean;
  readonly night: boolean;
  readonly bigBeats: number;
  readonly trenchHeldSeconds: number;
  readonly interactions: number;
}

export interface MusicRuntime {
  snapshot(): MusicRuntimeSnapshot;
  /** Called by the story layer when the light turns. */
  nightfall(): boolean;
  /** Temple entry and the large reveals. */
  bigBeat(): boolean;
  update(deltaSeconds: number): void;
  dispose(): void;
}

export interface MusicRuntimeOptions {
  readonly app: Application;
  readonly audio: AudioRuntime;
}

export const createMusicRuntime = ({ app, audio }: MusicRuntimeOptions): MusicRuntime => {
  const director = new MusicDirector();
  director.enterLevel();
  let interactions = 0;
  let discoveryTaken = false;

  const onInteraction = (payload: { interactionId?: string }): void => {
    interactions += 1;
    const id = payload.interactionId ?? "";
    if (discoveryTaken || !TRENCH_INTERACTIONS.has(id)) return;
    discoveryTaken = director.firstDiscovery();
  };
  app.on(INTERACTION_RAN_EVENT, onInteraction);

  const dominantProfile = (): string | null => {
    const zones = audio.snapshot().zones;
    const playing = zones.filter((zone) => zone.playing || zone.weight > 0.05);
    if (playing.length === 0) return null;
    return [...playing].sort((left, right) => right.weight - left.weight)[0]?.profile ?? null;
  };

  const update = (deltaSeconds: number): void => {
    const music = audio.music();
    // The runtime owns the end of a one-shot: when its buffer stops, the
    // director is told, and the theme can come back.
    const state = director.snapshot();
    if (state.name !== null && !state.loop && !music.playing) {
      director.oneShotFinished();
    }
    director.setTrench(dominantProfile() === TRENCH_PROFILE);
    const next = director.update(deltaSeconds);
    if (next.cue === null) {
      if (music.eventId !== null) audio.stopMusic({ fadeSeconds: 1.5 });
      return;
    }
    if (music.eventId !== next.cue) {
      audio.playMusic({ eventId: next.cue, loop: next.loop });
    }
  };

  app.on("update", update);

  return {
    snapshot: () => {
      const state = director.snapshot();
      const music = audio.music();
      return {
        cue: music.eventId ?? state.cue,
        name: state.name,
        loop: state.loop,
        reason: state.reason,
        playing: music.playing,
        night: state.night,
        bigBeats: state.bigBeats,
        trenchHeldSeconds: state.trenchHeld,
        interactions,
      };
    },
    nightfall: () => director.nightfall(),
    bigBeat: () => director.bigBeat(),
    update,
    dispose: () => {
      app.off(INTERACTION_RAN_EVENT, onInteraction);
      app.off("update", update);
      audio.stopMusic({ fadeSeconds: 0.2 });
    },
  };
};
