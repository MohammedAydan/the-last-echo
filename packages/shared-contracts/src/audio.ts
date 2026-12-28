/**
 * Audio contract (plan section 6.8).
 *
 * The catalog is data: a level names an audio event and never a file, so
 * re-recording a footstep changes the asset registry and nothing else. The
 * runtime resolves an event to its variant assets here.
 *
 * Every event id follows `audio.<group>.<name>` (docs/STORY_BIBLE.md 11.2) and
 * every variant names an entry in the asset registry.
 */
import type { AssetId, AudioEventId } from "./ids.js";

export const AUDIO_BUSES = ["voice", "ambience", "sfx", "music"] as const;
export type AudioBus = (typeof AUDIO_BUSES)[number];

export interface AudioEventDefinition {
  readonly id: AudioEventId;
  readonly bus: AudioBus;
  /** Asset ids in variant order; the runtime picks one per play. */
  readonly variants: readonly AssetId[];
  readonly gainDb: number;
  /** Random pitch spread in cents, so a repeated sample does not sound stamped. */
  readonly pitchJitterCents: number;
  /** False for UI and recorder clicks that belong to the player, not the world. */
  readonly spatial: boolean;
  /** Metres after which the event is silent. */
  readonly maxDistance: number;
  readonly loop: boolean;
}

const event = (id: string): AudioEventId => id as AudioEventId;
const asset = (id: string): AssetId => id as AssetId;

export const AUDIO_EVENTS: readonly AudioEventDefinition[] = [
  // Footsteps, one entry per collider surface (packages/gameplay/src/audio/footsteps.ts).
  {
    id: event("audio.step.sand"),
    bus: "sfx",
    variants: [
      asset("audio.footstep.sand_cc0_v1"),
      asset("audio.footstep.sand_cc0_v2"),
      asset("audio.footstep.sand_cc0_v3"),
      asset("audio.footstep.sand_v1"),
      asset("audio.footstep.sand_v2"),
      asset("audio.footstep.sand_v3"),
    ],
    gainDb: -6,
    pitchJitterCents: 70,
    spatial: true,
    maxDistance: 22,
    loop: false,
  },
  {
    id: event("audio.step.stone"),
    bus: "sfx",
    variants: [
      asset("audio.footstep.stone_cc0_v1"),
      asset("audio.footstep.stone_cc0_v2"),
      asset("audio.footstep.stone_cc0_v3"),
      asset("audio.footstep.stone_v1"),
      asset("audio.footstep.stone_v2"),
      asset("audio.footstep.stone_v3"),
    ],
    gainDb: -4,
    pitchJitterCents: 60,
    spatial: true,
    maxDistance: 28,
    loop: false,
  },
  {
    id: event("audio.step.wood"),
    bus: "sfx",
    variants: [
      asset("audio.footstep.wood_cc0_v1"),
      asset("audio.footstep.wood_cc0_v2"),
      asset("audio.footstep.wood_cc0_v3"),
      asset("audio.footstep.wood_v1"),
      asset("audio.footstep.wood_v2"),
    ],
    gainDb: -4,
    pitchJitterCents: 60,
    spatial: true,
    maxDistance: 24,
    loop: false,
  },
  {
    id: event("audio.step.metal"),
    bus: "sfx",
    variants: [
      asset("audio.footstep.metal_cc0_v1"),
      asset("audio.footstep.metal_cc0_v2"),
      asset("audio.footstep.metal_cc0_v3"),
      asset("audio.footstep.metal_v1"),
      asset("audio.footstep.metal_v2"),
    ],
    gainDb: -5,
    pitchJitterCents: 45,
    spatial: true,
    maxDistance: 26,
    loop: false,
  },
  {
    id: event("audio.step.water"),
    bus: "sfx",
    variants: [
      asset("audio.footstep.water_cc0_v1"),
      asset("audio.footstep.water_cc0_v2"),
      asset("audio.footstep.water_cc0_v3"),
      asset("audio.footstep.water_v1"),
      asset("audio.footstep.water_v2"),
    ],
    gainDb: -6,
    pitchJitterCents: 80,
    spatial: true,
    maxDistance: 20,
    loop: false,
  },

  {
    id: event("audio.step.gravel"),
    bus: "sfx",
    variants: [asset("audio.footstep.gravel_cc0_v1"), asset("audio.footstep.gravel_cc0_v2"), asset("audio.footstep.gravel_cc0_v3")],
    gainDb: -6,
    pitchJitterCents: 80,
    spatial: true,
    maxDistance: 24,
    loop: false,
  },
  {
    id: event("audio.step.mud"),
    bus: "sfx",
    variants: [asset("audio.footstep.mud_cc0_v1"), asset("audio.footstep.mud_cc0_v2"), asset("audio.footstep.mud_cc0_v3")],
    gainDb: -7,
    pitchJitterCents: 70,
    spatial: true,
    maxDistance: 20,
    loop: false,
  },

  // The recorder's own mechanics.
  {
    id: event("audio.recorder.click"),
    bus: "sfx",
    variants: [asset("audio.recorder.click_v1"), asset("audio.recorder.click_v2")],
    gainDb: -10,
    pitchJitterCents: 30,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
  {
    id: event("audio.recorder.arm"),
    bus: "sfx",
    variants: [asset("audio.recorder.arm_v1")],
    gainDb: -12,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
  {
    id: event("audio.recorder.filter"),
    bus: "sfx",
    variants: [asset("audio.recorder.filter_v1")],
    gainDb: -12,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
  {
    id: event("audio.recorder.play"),
    bus: "voice",
    variants: [asset("audio.recorder.play_v1")],
    gainDb: -4,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 30,
    loop: false,
  },

  // Puzzle material: the calibration pulse, the three vessels, the gate.
  {
    id: event("audio.puzzle.pulse"),
    bus: "sfx",
    variants: [asset("audio.puzzle.pulse_v1")],
    gainDb: -3,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 45,
    loop: false,
  },
  {
    id: event("audio.puzzle.strike.stone"),
    bus: "sfx",
    variants: [asset("audio.puzzle.strike_stone_v1")],
    gainDb: -4,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 30,
    loop: false,
  },
  {
    id: event("audio.puzzle.strike.metal"),
    bus: "sfx",
    variants: [asset("audio.puzzle.strike_metal_v1")],
    gainDb: -4,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 30,
    loop: false,
  },
  {
    id: event("audio.puzzle.strike.clay"),
    bus: "sfx",
    variants: [asset("audio.puzzle.strike_clay_v1")],
    gainDb: -5,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 30,
    loop: false,
  },
  {
    id: event("audio.puzzle.gate"),
    bus: "sfx",
    variants: [asset("audio.puzzle.gate_v1")],
    gainDb: -6,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 35,
    loop: false,
  },

  // Ambience beds. Looping, one instance per zone.
  {
    id: event("audio.ambience.wind_open"),
    bus: "ambience",
    variants: [asset("audio.ambience.wind_desert_cc0"), asset("audio.ambience.wind_desert_ccby"), asset("audio.ambience.wind_open_v1")],
    gainDb: -8,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.camp"),
    bus: "ambience",
    variants: [asset("audio.ambience.camp_v1")],
    gainDb: -14,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.generator"),
    bus: "ambience",
    variants: [asset("audio.ambience.generator_v1")],
    gainDb: -10,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 25,
    loop: true,
  },
  {
    id: event("audio.ambience.room_tone"),
    bus: "ambience",
    variants: [asset("audio.ambience.room_tone_v1")],
    gainDb: -16,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.tunnel"),
    bus: "ambience",
    variants: [asset("audio.ambience.tunnel_drip_cc0"), asset("audio.ambience.tunnel_v1")],
    gainDb: -12,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },

  {
    id: event("audio.ambience.street_night"),
    bus: "ambience",
    variants: [asset("audio.ambience.street_night_v1")],
    gainDb: -12,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.distant_horn"),
    bus: "ambience",
    variants: [asset("audio.ambience.distant_horn_v1")],
    gainDb: -18,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 60,
    loop: false,
  },

  // Licensed beds and foley from the sound scout (OpenGameArt, CC0).
  {
    id: event("audio.ambience.city_hum"),
    bus: "ambience",
    variants: [asset("audio.ambience.city_hum_cc0")],
    gainDb: -22,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.birds_dawn"),
    bus: "ambience",
    variants: [asset("audio.ambience.bird_dawn_ccby_v1"), asset("audio.ambience.bird_dawn_ccby_v2"), asset("audio.ambience.birds_dawn_cc0")],
    gainDb: -24,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.crows"),
    bus: "ambience",
    variants: [asset("audio.ambience.crows_cc0")],
    gainDb: -26,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.wind_gust"),
    bus: "ambience",
    variants: [asset("audio.ambience.wind_gust_cc0")],
    gainDb: -20,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.sfx.crow_caw"),
    bus: "sfx",
    variants: [asset("audio.sfx.crow_caw_cc0")],
    gainDb: -12,
    pitchJitterCents: 120,
    spatial: true,
    maxDistance: 60,
    loop: false,
  },
  {
    id: event("audio.foley.cloth"),
    bus: "sfx",
    variants: [asset("audio.cloth.move_cc0_v1"), asset("audio.cloth.move_cc0_v2"), asset("audio.cloth.move_cc0_v3")],
    gainDb: -14,
    pitchJitterCents: 90,
    spatial: true,
    maxDistance: 14,
    loop: false,
  },
  {
    id: event("audio.foley.gear"),
    bus: "sfx",
    variants: [asset("audio.gear.move_cc0_v1"), asset("audio.gear.move_cc0_v2")],
    gainDb: -16,
    pitchJitterCents: 70,
    spatial: true,
    maxDistance: 14,
    loop: false,
  },
  {
    id: event("audio.music.sting"),
    bus: "music",
    variants: [asset("audio.music.sting_desert_mystic_cc0")],
    // The file is mastered hot (rms 0.30), so it needs 12 dB off to sit with
    // the beds instead of on top of them.
    gainDb: -12,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },

  // Licensed one-shots: doors, hatches, digging and cloth (batch 2).
  {
    id: event("audio.foley.door.wood_open"),
    bus: "sfx",
    variants: [asset("audio.sfx.door.wood_open_cc0")],
    gainDb: -8,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 30,
    loop: false,
  },
  {
    id: event("audio.foley.door.wood_close"),
    bus: "sfx",
    variants: [asset("audio.sfx.door.wood_close_cc0")],
    gainDb: -8,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 30,
    loop: false,
  },
  {
    id: event("audio.foley.hatch.open"),
    bus: "sfx",
    variants: [asset("audio.sfx.hatch.metal_open_cc0")],
    gainDb: -8,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 35,
    loop: false,
  },
  {
    id: event("audio.foley.hatch.close"),
    bus: "sfx",
    variants: [asset("audio.sfx.hatch.metal_close_cc0")],
    gainDb: -8,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 35,
    loop: false,
  },
  {
    id: event("audio.foley.hatch.latch"),
    bus: "sfx",
    variants: [asset("audio.sfx.hatch.latch_cc0")],
    gainDb: -14,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 18,
    loop: false,
  },
  {
    id: event("audio.foley.dig.sand"),
    bus: "sfx",
    variants: [asset("audio.sfx.dig.sand_cc0")],
    gainDb: -8,
    pitchJitterCents: 90,
    spatial: true,
    maxDistance: 20,
    loop: false,
  },
  {
    id: event("audio.foley.dig.stone"),
    bus: "sfx",
    variants: [asset("audio.sfx.dig.stone_scrape_cc0_v1"), asset("audio.sfx.dig.stone_scrape_cc0_v2")],
    gainDb: -10,
    pitchJitterCents: 70,
    spatial: true,
    maxDistance: 22,
    loop: false,
  },
  {
    id: event("audio.foley.pick.stone"),
    bus: "sfx",
    variants: [asset("audio.sfx.pick.stone_ccby_v1"), asset("audio.sfx.pick.stone_ccby_v2")],
    gainDb: -6,
    pitchJitterCents: 60,
    spatial: true,
    maxDistance: 30,
    loop: false,
  },
  {
    id: event("audio.foley.canvas"),
    bus: "sfx",
    variants: [asset("audio.sfx.canvas.rustle_ccby_v1"), asset("audio.sfx.canvas.rustle_ccby_v2"), asset("audio.sfx.canvas.rustle_ccby_v3")],
    gainDb: -12,
    pitchJitterCents: 90,
    spatial: true,
    maxDistance: 16,
    loop: false,
  },

  // Licensed one-shots: tent canvas, crates, tools, paper and sand (batch 3).
  {
    id: event("audio.foley.tent.flap_open"),
    bus: "sfx",
    variants: [asset("audio.sfx.tent.flap_open_ccby")],
    gainDb: -10,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 20,
    loop: false,
  },
  {
    id: event("audio.foley.tent.flap_close"),
    bus: "sfx",
    variants: [asset("audio.sfx.tent.flap_close_ccby")],
    gainDb: -10,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 20,
    loop: false,
  },
  {
    id: event("audio.foley.crate.open"),
    bus: "sfx",
    variants: [asset("audio.sfx.crate.open_cc0")],
    gainDb: -12,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 18,
    loop: false,
  },
  {
    id: event("audio.foley.crate.close"),
    bus: "sfx",
    variants: [asset("audio.sfx.crate.close_cc0")],
    gainDb: -12,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 18,
    loop: false,
  },
  {
    id: event("audio.foley.tools"),
    bus: "sfx",
    variants: [asset("audio.sfx.tools.shift_cc0_v1"), asset("audio.sfx.tools.shift_cc0_v2"), asset("audio.sfx.tools.shift_cc0_v3")],
    gainDb: -16,
    pitchJitterCents: 90,
    spatial: true,
    maxDistance: 14,
    loop: false,
  },
  {
    id: event("audio.foley.map"),
    bus: "sfx",
    variants: [asset("audio.sfx.map.open_cc0"), asset("audio.sfx.map.close_cc0")],
    gainDb: -12,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 12,
    loop: false,
  },
  {
    id: event("audio.foley.paper"),
    bus: "sfx",
    variants: [asset("audio.sfx.paper.rustle_cc0")],
    gainDb: -18,
    pitchJitterCents: 110,
    spatial: true,
    maxDistance: 10,
    loop: false,
  },
  {
    id: event("audio.foley.sand_slide"),
    bus: "sfx",
    variants: [asset("audio.sfx.sand.slide_cc0_v1"), asset("audio.sfx.sand.slide_cc0_v2")],
    gainDb: -8,
    pitchJitterCents: 60,
    spatial: true,
    maxDistance: 30,
    loop: false,
  },

  // Reverb impulse responses. Each is a synthesised room, played through a
  // convolver, so a corridor answers and open desert does not.
  {
    id: event("audio.reverb.open_air"),
    bus: "ambience",
    variants: [asset("audio.reverb.open_air_v1")],
    gainDb: -6,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
  {
    id: event("audio.reverb.small_room"),
    bus: "ambience",
    variants: [asset("audio.reverb.small_room_v1")],
    gainDb: -6,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
  {
    id: event("audio.reverb.corridor"),
    bus: "ambience",
    variants: [asset("audio.reverb.corridor_v1")],
    gainDb: -6,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
  {
    id: event("audio.reverb.tunnel"),
    bus: "ambience",
    variants: [asset("audio.reverb.tunnel_v1")],
    gainDb: -6,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },

  // Interface.
  {
    id: event("audio.ui.tick"),
    bus: "sfx",
    variants: [asset("audio.ui.tick_v1")],
    gainDb: -18,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
  // Licensed beds and music (batch 4). Beds arrive level-matched by the
  // scout (-26..-30 dBFS RMS, music -18, -1 dBFS peak), so they are used as
  // delivered and never peak-normalised: a peak-normalised fire would sit 15 dB
  // over the wind it is meant to sit under.
  {
    id: event("audio.ambience.fire_camp"),
    bus: "ambience",
    variants: [asset("audio.ambience.fire_camp_cc0"), asset("audio.ambience.fire_close_ccby")],
    gainDb: -10,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.crickets_night"),
    bus: "ambience",
    variants: [asset("audio.ambience.crickets_night_cc0")],
    gainDb: -12,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.camp_murmur"),
    bus: "ambience",
    variants: [asset("audio.ambience.camp_murmur_pd")],
    gainDb: -18,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.city_distant"),
    bus: "ambience",
    variants: [asset("audio.ambience.city_distant_pd")],
    gainDb: -20,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.music.desert_mystic"),
    bus: "music",
    variants: [asset("audio.music.desert_mystic_1_cc0")],
    gainDb: -10,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
  {
    id: event("audio.music.desert_mystic_dynastic"),
    bus: "music",
    variants: [asset("audio.music.desert_mystic_3_cc0")],
    gainDb: -10,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
  {
    id: event("audio.music.desert_loop"),
    bus: "music",
    variants: [asset("audio.music.desert_loop_cc0")],
    gainDb: -12,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.music.night_temple"),
    bus: "music",
    variants: [asset("audio.music.night_temple_cc0")],
    gainDb: -10,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
  {
    id: event("audio.music.caravan"),
    bus: "music",
    variants: [asset("audio.music.desert_caravan_cc0")],
    gainDb: -10,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
  {
    id: event("audio.music.watch_the_sand"),
    bus: "music",
    variants: [asset("audio.music.watch_the_sand_cc0")],
    gainDb: -12,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.music.tension_theme"),
    bus: "music",
    variants: [asset("audio.music.tension_theme_cc0")],
    gainDb: -11,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
  {
    id: event("audio.music.tension_distress"),
    bus: "music",
    variants: [asset("audio.music.tension_aflicao_cc0")],
    gainDb: -11,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
  {
    id: event("audio.music.desert_sanctuary"),
    bus: "music",
    variants: [asset("audio.music.desert_sanctuary_ccby")],
    gainDb: -10,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
  {
    id: event("audio.music.night_in_the_desert"),
    bus: "music",
    variants: [asset("audio.music.night_in_the_desert_ccby")],
    gainDb: -10,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: false,
  },
];

const INDEX: ReadonlyMap<string, AudioEventDefinition> = new Map(AUDIO_EVENTS.map((entry) => [entry.id, entry]));

export const audioEventDefinition = (id: string): AudioEventDefinition | undefined => INDEX.get(id);

export const AUDIO_EVENT_IDS: ReadonlySet<string> = new Set(AUDIO_EVENTS.map((entry) => entry.id));

/** Every variant asset id, so the registry and the catalog can be checked against each other. */
export const AUDIO_VARIANT_ASSET_IDS: readonly AssetId[] = AUDIO_EVENTS.flatMap((entry) => entry.variants);

/**
 * Ambience profiles a zone may name. The audio runtime owns what each profile
 * sounds like; the level only picks one, so a manifest never hard-codes layers.
 */
export const AMBIENCE_PROFILE_IDS = [
  "desert_open",
  "camp_generator",
  "tent_interior",
  "dig_trench",
  "tunnel_deep",
  "stone_interior",
  "street_night",
  "test_room",
] as const;
export type AmbienceProfileId = (typeof AMBIENCE_PROFILE_IDS)[number];

export const isAmbienceProfileId = (value: string): value is AmbienceProfileId =>
  (AMBIENCE_PROFILE_IDS as readonly string[]).includes(value);

/**
 * The spaces a level can put around the player. A reverb is not a decoration:
 * it is what tells the ear whether it is indoors, and it is the one thing that
 * makes a flat mix sound recorded rather than assembled.
 */
export const REVERB_SPACE_IDS = ["open_air", "small_room", "corridor", "tunnel"] as const;
export type ReverbSpaceId = (typeof REVERB_SPACE_IDS)[number];

export const isReverbSpaceId = (value: string): value is ReverbSpaceId =>
  (REVERB_SPACE_IDS as readonly string[]).includes(value);
