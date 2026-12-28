/**
 * Ambience profiles. A level picks a profile id; what the profile sounds like
 * lives here, so re-authoring a bed is not a level edit.
 *
 * The story bible's layers (section 9.2): ambience, foley, environmental cues.
 * Nothing here is music; the bible is explicit that constant horror music is
 * wrong and that silence is part of the design.
 */
import type { AmbienceProfileId, AudioEventId } from "@echo/shared-contracts";

export interface AmbienceLayer {
  readonly event: AudioEventId;
  readonly gainDb: number;
  /** Slow level drift, in Hz and dB, so a bed never sits perfectly still. */
  readonly driftHz?: number;
  readonly driftDb?: number;
}

export interface AmbienceProfile {
  readonly id: AmbienceProfileId;
  readonly layers: readonly AmbienceLayer[];
  /** What the player should be able to name about this space with eyes closed. */
  readonly description: string;
}

const layer = (event: string, gainDb: number, driftHz?: number, driftDb?: number): AmbienceLayer => ({
  event: event as AudioEventId,
  gainDb,
  ...(driftHz === undefined ? {} : { driftHz }),
  ...(driftDb === undefined ? {} : { driftDb }),
});

export const AMBIENCE_PROFILES: Readonly<Record<AmbienceProfileId, AmbienceProfile>> = {
  desert_open: {
    id: "desert_open",
    description: "Wind over open sand, thin and wide, with the camp far behind you.",
    layers: [layer("audio.ambience.wind_open", 0, 0.05, 3), layer("audio.ambience.camp", -12, 0.03, 2)],
  },
  camp_generator: {
    id: "camp_generator",
    description: "A generator running under everything, wind outside the canvas.",
    layers: [layer("audio.ambience.generator", 0, 0.09, 1.5), layer("audio.ambience.wind_open", -10, 0.04, 2)],
  },
  tent_interior: {
    id: "tent_interior",
    description: "Canvas walls killing the wind, a room tone with no air movement.",
    layers: [layer("audio.ambience.room_tone", 0), layer("audio.ambience.wind_open", -20, 0.04, 2)],
  },
  dig_trench: {
    id: "dig_trench",
    description: "Below ground level: wind above the lip, stone close on both sides.",
    layers: [layer("audio.ambience.tunnel", -4, 0.05, 2), layer("audio.ambience.wind_open", -8, 0.04, 2.5)],
  },
  tunnel_deep: {
    id: "tunnel_deep",
    description: "A corridor that answers: room tone with a long tail and no wind.",
    layers: [layer("audio.ambience.tunnel", 0, 0.04, 1.5), layer("audio.ambience.room_tone", -6)],
  },
  test_room: {
    id: "test_room",
    description: "Test room: a flat room tone so a check hears the event, not the bed.",
    layers: [layer("audio.ambience.room_tone", -6)],
  },
};

export const ambienceProfile = (id: string): AmbienceProfile | undefined =>
  (AMBIENCE_PROFILES as Record<string, AmbienceProfile | undefined>)[id];
