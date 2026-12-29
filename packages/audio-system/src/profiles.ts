/**
 * Ambience profiles. A level picks a profile id; what the profile sounds like
 * lives here, so re-authoring a bed is not a level edit.
 *
 * The story bible's layers (section 9.2): ambience, foley, environmental cues.
 * Nothing here is music; the bible is explicit that constant horror music is
 * wrong and that silence is part of the design.
 */
import type { AmbienceProfileId, AudioEventId, ReverbSpaceId } from "@echo/shared-contracts";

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
  /** The space this profile sits in, which is what the reverb follows. */
  readonly reverb: ReverbSpaceId;
  /** Trim on the whole bed, so it sits under footsteps and dialogue. */
  readonly trimDb: number;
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
  // The same open desert without the distant city: the city hum is the heaviest
  // bed in the library, and the field level has no city on its horizon.
  desert_field: {
    id: "desert_field",
    reverb: "open_air",
    trimDb: -2,
    description: "Wind over open sand, thin and wide, with the camp far behind you and no city.",
    layers: [
      layer("audio.ambience.wind_open", 0, 0.05, 3),
      layer("audio.ambience.wind_gust", -20, 0.04, 4),
      layer("audio.ambience.camp", -12, 0.03, 2),
      layer("audio.ambience.birds_dawn", -24, 0.02, 3),
      layer("audio.ambience.dawn_desert", -22, 0.01, 2),
      layer("audio.ambience.fire_camp", -12, 0.03, 2),
      layer("audio.ambience.camp_murmur", -16, 0.02, 2),
      layer("audio.ambience.wind_strong", -18, 0.02, 3),
      layer("audio.ambience.wind_whistle", -22, 0.03, 3),
      layer("audio.ambience.sand_wind", -20, 0.02, 2),
      layer("audio.ambience.steppe_insects", -24, 0.01, 2),
    ],
  },
  desert_open: {
    id: "desert_open",
    reverb: "open_air",
    trimDb: -2,
    description: "Wind over open sand, thin and wide, with the camp far behind you.",
    layers: [
      layer("audio.ambience.wind_open", 0, 0.05, 3),
      layer("audio.ambience.wind_gust", -20, 0.04, 4),
      // The sand storm, the whistle at the edge and the ground itself moving,
      // all low: they colour the wind, they do not replace it.
      layer("audio.ambience.wind_strong", -18, 0.02, 3),
      layer("audio.ambience.wind_whistle", -22, 0.03, 3),
      layer("audio.ambience.sand_wind", -20, 0.02, 2),
      layer("audio.ambience.steppe_insects", -24, 0.01, 2),
      layer("audio.ambience.camp", -12, 0.03, 2),
      layer("audio.ambience.birds_dawn", -24, 0.02, 3),
      layer("audio.ambience.dawn_desert", -22, 0.01, 2),
      layer("audio.ambience.city_hum", -22, 0.01, 2),
      // Camp far behind you: fire and voices only as a wash, never close.
      layer("audio.ambience.fire_camp", -12, 0.03, 2),
      layer("audio.ambience.camp_murmur", -16, 0.02, 2),
    ],
  },
  camp_generator: {
    id: "camp_generator",
    reverb: "open_air",
    trimDb: -3,
    description: "A generator running under everything, wind outside the canvas.",
    layers: [
      layer("audio.ambience.generator", 0, 0.09, 1.5),
      layer("audio.ambience.wind_open", -10, 0.04, 2),
      layer("audio.ambience.fire_camp", -6, 0.05, 3),
      layer("audio.ambience.crickets_night", -14, 0.02, 2),
      layer("audio.ambience.camp_murmur", -16, 0.02, 3),
      layer("audio.ambience.market", -24, 0.02, 2),
    ],
  },
  tent_interior: {
    id: "tent_interior",
    reverb: "small_room",
    trimDb: -4,
    description: "Canvas walls killing the wind, a room tone with no air movement.",
    layers: [
      layer("audio.ambience.room_tone", 0),
      layer("audio.ambience.wind_open", -20, 0.04, 2),
      layer("audio.ambience.camp_murmur", -26, 0.02, 2),
      layer("audio.ambience.tent_flap", -20, 0.04, 3),
    ],
  },
  dig_trench: {
    id: "dig_trench",
    reverb: "corridor",
    trimDb: -3,
    description: "Below ground level: wind above the lip, stone close on both sides.",
    layers: [layer("audio.ambience.tunnel", -4, 0.05, 2), layer("audio.ambience.wind_open", -8, 0.04, 2.5)],
  },
  tunnel_deep: {
    id: "tunnel_deep",
    reverb: "tunnel",
    trimDb: -2,
    description: "A corridor that answers: room tone with a long tail and no wind.",
    layers: [layer("audio.ambience.tunnel", 0, 0.04, 1.5), layer("audio.ambience.room_tone", -6)],
  },
  stone_interior: {
    id: "stone_interior",
    reverb: "small_room",
    trimDb: -4,
    description: "A stone room with no wind: room tone, a little water, and every step answering off the walls.",
    layers: [layer("audio.ambience.room_tone", 0), layer("audio.ambience.tunnel", -18, 0.04, 2)],
  },
  street_night: {
    id: "street_night",
    reverb: "corridor",
    trimDb: -3,
    description: "A city street at night: traffic two blocks away, a horn, nothing close.",
    layers: [
      layer("audio.ambience.city_hum", 0, 0.02, 2.5),
      layer("audio.ambience.crows", -26, 0.02, 4),
      layer("audio.ambience.wind_gust", -24, 0.03, 3),
      layer("audio.ambience.distant_horn", -14, 0.02, 4),
    ],
  },
  test_room: {
    id: "test_room",
    reverb: "small_room",
    trimDb: -6,
    description: "Test room: a flat room tone so a check hears the event, not the bed.",
    layers: [layer("audio.ambience.room_tone", -6)],
  },
};

export const ambienceProfile = (id: string): AmbienceProfile | undefined =>
  (AMBIENCE_PROFILES as Record<string, AmbienceProfile | undefined>)[id];
