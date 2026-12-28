import { describe, expect, it } from "vitest";
import { MUSIC_CUES, MusicDirector, TRENCH_BED_DELAY_SECONDS } from "@echo/audio-system";
import { AUDIO_EVENTS, audioEventDefinition } from "@echo/shared-contracts";

const director = (): MusicDirector => new MusicDirector();

describe("music direction", () => {
  it("stays silent until the level asks for its theme", () => {
    const music = director();
    expect(music.update(1).cue).toBeNull();
    music.enterLevel();
    const state = music.update(1);
    expect(state.cue).toBe(MUSIC_CUES.level);
    expect(state.loop).toBe(true);
  });

  it("plays the discovery cue once, then hands back to the theme", () => {
    const music = director();
    music.enterLevel();
    expect(music.firstDiscovery()).toBe(true);
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.discovery);
    expect(music.update(0.1).loop).toBe(false);
    // A second discovery while the cue is running does not restart or stack it.
    expect(music.firstDiscovery()).toBe(false);
    music.oneShotFinished();
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.level);
  });

  it("lets nightfall interrupt, once per level", () => {
    const music = director();
    music.enterLevel();
    expect(music.nightfall()).toBe(true);
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.night);
    music.oneShotFinished();
    expect(music.nightfall()).toBe(false);
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.level);
  });

  it("queues a beat that arrives while another cue is speaking", () => {
    const music = director();
    music.enterLevel();
    music.firstDiscovery();
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.discovery);
    // Night falls during the discovery cue: it waits rather than stacking or vanishing.
    expect(music.nightfall()).toBe(true);
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.discovery);
    music.oneShotFinished();
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.night);
    music.oneShotFinished();
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.level);
  });

  it("holds the big-beat cue for temple entries only", () => {
    const music = director();
    music.enterLevel();
    expect(music.bigBeat()).toBe(true);
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.bigBeat);
    // A second reveal does not stack on the first; it waits its turn.
    expect(music.bigBeat()).toBe(true);
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.bigBeat);
    expect(music.snapshot().bigBeats).toBe(2);
    music.oneShotFinished();
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.bigBeat);
    music.oneShotFinished();
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.level);
  });

  it("gives the trench a bed only after a long dig, and drops it when the dig stops", () => {
    const music = director();
    music.enterLevel();
    music.setTrench(true);
    expect(music.update(TRENCH_BED_DELAY_SECONDS - 1).cue).toBe(MUSIC_CUES.level);
    expect(music.update(2).cue).toBe(MUSIC_CUES.trench);
    expect(music.update(2).loop).toBe(true);
    // A cue still wins over the bed: the bed is what plays when nothing else is.
    music.firstDiscovery();
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.discovery);
    music.oneShotFinished();
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.trench);
    music.setTrench(false);
    expect(music.update(0.1).cue).toBe(MUSIC_CUES.level);
    music.setTrench(true);
    expect(music.update(1).cue).toBe(MUSIC_CUES.level);
  });

  it("names only cues that exist on the music bus", () => {
    for (const [name, cue] of Object.entries(MUSIC_CUES)) {
      const definition = audioEventDefinition(cue);
      expect(definition, `${name} (${cue}) is not in the catalog`).toBeDefined();
      expect(definition?.bus, `${name} must be on the music bus`).toBe("music");
    }
    const music = AUDIO_EVENTS.filter((entry) => entry.bus === "music").map((entry) => entry.id);
    for (const cue of Object.values(MUSIC_CUES)) expect(music).toContain(cue);
  });
});
