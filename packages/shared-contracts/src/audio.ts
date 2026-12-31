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
  // The step events carry no gain of their own. Each take's correction is
  // measured into the registry by audio:refresh against the level the player
  // hears, so an event gain here would be a second, hand-typed correction
  // stacked on a measured one - and a -6 here forced the quiet takes to ask for
  // +7 dB they did not have the headroom for.
  {
    id: event("audio.step.sand"),
    bus: "sfx",
    variants: [asset("audio.footstep.sand_walk_ccby_v1"), asset("audio.footstep.sand_walk_ccby_v2"), asset("audio.footstep.sand_walk_ccby_v3"), asset("audio.footstep.sand_run_ccby_v1"), asset("audio.footstep.sand_run_ccby_v2"), asset("audio.footstep.sand_run_ccby_v3"), asset("audio.footstep.sand_stop_ccby"), 
      asset("audio.footstep.sand_cc0_v1"),
      asset("audio.footstep.sand_cc0_v2"),
      asset("audio.footstep.sand_cc0_v3"),
    ],
    gainDb: 0,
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
    gainDb: 0,
    pitchJitterCents: 60,
    spatial: true,
    maxDistance: 28,
    loop: false,
  },
  {
    id: event("audio.step.wood"),
    bus: "sfx",
    variants: [asset("audio.step.woodmetal_cc0_v1"), asset("audio.step.woodmetal_cc0_v2"), 
      asset("audio.footstep.wood_cc0_v1"),
      asset("audio.footstep.wood_cc0_v2"),
      asset("audio.footstep.wood_cc0_v3"),
      asset("audio.footstep.wood_v1"),
      asset("audio.footstep.wood_v2"),
    ],
    gainDb: 0,
    pitchJitterCents: 60,
    spatial: true,
    maxDistance: 24,
    loop: false,
  },
  {
    id: event("audio.step.metal"),
    bus: "sfx",
    // The shared wood/metal takes are out of the metal pool: a step on the
    // generator and a step on a crate were the same file, so metal was not a
    // surface, it was wood with a different name.
    variants: [
      asset("audio.footstep.metal_cc0_v1"),
      asset("audio.footstep.metal_cc0_v2"),
      asset("audio.footstep.metal_cc0_v3"),
      asset("audio.footstep.metal_v1"),
      asset("audio.footstep.metal_v2"),
    ],
    gainDb: 0,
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
    gainDb: 0,
    pitchJitterCents: 80,
    spatial: true,
    maxDistance: 20,
    loop: false,
  },

  {
    id: event("audio.step.gravel"),
    bus: "sfx",
    // Four of the ten takes that used to sit here - audio.step.gravel_cc0_v1
    // to _v4 - were 370 ms long against a 262 ms surface, and cutting them to
    // fit took their crunch with the tail: measured, they lost 8 to 24 per cent
    // of their energy and dropped from 2600 Hz to 1286. A gravel step that is
    // dull is the wrong sound for gravel, so the four are out of the event and
    // the six that survive are the ones that fit and stay bright. The takes are
    // still in the library and still licensed; nothing references them.
    variants: [asset("audio.footstep.gravel_ccby_v1"), asset("audio.footstep.gravel_ccby_v2"), asset("audio.footstep.gravel_ccby_v3"), asset("audio.footstep.gravel_cc0_v1"), asset("audio.footstep.gravel_cc0_v2"), asset("audio.footstep.gravel_cc0_v3")],
    gainDb: 0,
    pitchJitterCents: 80,
    spatial: true,
    maxDistance: 24,
    loop: false,
  },
  {
    id: event("audio.step.mud"),
    bus: "sfx",
    variants: [asset("audio.footstep.mud_cc0_v1"), asset("audio.footstep.mud_cc0_v2"), asset("audio.footstep.mud_cc0_v3")],
    gainDb: 0,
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
    // The synthesised copy is out of the pool: its centroid was 2825 Hz against
    // 975, 1104 and 254 for the three real beds, so one play in four was a hiss
    // nearly two octaves too bright in the dominant bed of the level.
    variants: [asset("audio.ambience.wind_calm_pd"), asset("audio.ambience.wind_desert_cc0"), asset("audio.ambience.wind_desert_ccby")],
    gainDb: -8,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.generator"),
    bus: "ambience",
    variants: [asset("audio.ambience.generator_petrol_pd")],
    gainDb: -10,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 25,
    loop: true,
  },
  {
    // Two takes, both verified as Arabic speech by a recogniser. Four more were
    // delivered and left out: two were not speech and two could not be checked.
    id: event("audio.ambience.camp_voice"),
    bus: "ambience",
    variants: [asset("audio.ambience.camp_voice_pd_v1"), asset("audio.ambience.camp_voice_pd_v2")],
    gainDb: -18,
    pitchJitterCents: 60,
    spatial: true,
    maxDistance: 30,
    loop: false,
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
    variants: [asset("audio.ambience.city_hum_bed_cc0"), asset("audio.ambience.city_hum_cc0")],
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
    variants: [asset("audio.sfx.dig.hit_pd_v1"), asset("audio.sfx.dig.hit_pd_v2"), asset("audio.sfx.dig.hit_pd_v3"), asset("audio.sfx.dig.hit_pd_v4"), asset("audio.sfx.dig.sand_cc0")],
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
    variants: [asset("audio.sfx.canvas.flap_pd_v1"), asset("audio.sfx.canvas.flap_pd_v2"), asset("audio.sfx.canvas.flap_pd_v3"), asset("audio.sfx.canvas.rustle_ccby_v1"), asset("audio.sfx.canvas.rustle_ccby_v2"), asset("audio.sfx.canvas.rustle_ccby_v3")],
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
    // A real fire: 124 crackle events per minute, where the two files it replaces
    // measured zero above median +6 dB and were rumbles named fire.
    id: event("audio.ambience.fire_camp"),
    bus: "ambience",
    variants: [asset("audio.ambience.fire_camp_pd"), asset("audio.foley.crackle_fire_pd_v1"), asset("audio.foley.crackle_fire_pd_v2"), asset("audio.foley.crackle_fire_pd_v3")],
    gainDb: -12,
    pitchJitterCents: 40,
    spatial: true,
    maxDistance: 20,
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
    variants: [asset("audio.ambience.camp_murmur_arabic_cc0")],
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
  // Batch 5: a market, a stone hall, and the dig's own floor underfoot.
  {
    id: event("audio.step.rubble"),
    bus: "sfx",
    variants: [asset("audio.step.rubble_cc0_v1"), asset("audio.step.rubble_cc0_v2"), asset("audio.step.rubble_cc0_v3"), asset("audio.step.rubble_cc0_v4"), asset("audio.step.rubble_cc0_v5"), asset("audio.step.rubble_cc0_v6")],
    gainDb: 0,
    pitchJitterCents: 80,
    spatial: true,
    maxDistance: 20,
    loop: false,
  },
  {
    id: event("audio.step.debris"),
    bus: "sfx",
    variants: [asset("audio.step.debris_cc0_v1"), asset("audio.step.debris_cc0_v2"), asset("audio.step.debris_cc0_v3"), asset("audio.step.debris_cc0_v4")],
    gainDb: 0,
    pitchJitterCents: 90,
    spatial: true,
    maxDistance: 20,
    loop: false,
  },
  {
    id: event("audio.ambience.market"),
    bus: "ambience",
    variants: [asset("audio.ambience.market_arabic_cc0")],
    gainDb: -16,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.stone_hall"),
    bus: "ambience",
    variants: [asset("audio.ambience.stone_hall_cc0")],
    gainDb: -12,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  // Walk beds: what a surface sounds like while you are moving over it. The
  // footstep one-shots play on top; the bed fades out when the steps stop.
  {
    id: event("audio.surface.rubble_walk"),
    bus: "ambience",
    variants: [asset("audio.ambience.rubble_walk_cc0_bed")],
    gainDb: -18,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.surface.debris_walk"),
    bus: "ambience",
    variants: [asset("audio.ambience.debris_walk_cc0_bed")],
    gainDb: -18,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.surface.gravel_walk"),
    bus: "ambience",
    variants: [asset("audio.ambience.gravel_walk_cc0_bed")],
    gainDb: -20,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    // Sand and stone are where the player spends the level, and they had no bed:
    // a one-shot per step with nothing under it reads as a click in a vacuum.
    // -15 dB is the measured point where the bed is clear in the gaps between
    // steps and adds under 1 dB to the step itself.
    id: event("audio.surface.sand_walk"),
    bus: "ambience",
    variants: [asset("audio.surface.sand_walk_pd")],
    gainDb: -15,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    // Metal had no bed of its own and shared wood's, so a crate and the generator
    // were the same object underfoot. Sixteen strides of the five real metal
    // takes, sequenced at a 0.52 s stride with ±2.5 dB and ±40 cents per step,
    // then folded 150 ms so the loop wraps audio into audio. Edited from
    // recordings, not synthesised.
    id: event("audio.surface.metal_walk"),
    bus: "ambience",
    variants: [asset("audio.surface.metal_walk_cc0")],
    gainDb: -15,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.surface.stone_walk"),
    bus: "ambience",
    variants: [asset("audio.surface.stone_walk_ccby")],
    gainDb: -15,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    // Distance layer only: sand moving out past the spoil heap, never near.
    id: event("audio.ambience.sand_hiss"),
    bus: "ambience",
    variants: [asset("audio.ambience.sand_hiss_pd")],
    gainDb: -30,
    pitchJitterCents: 0,
    spatial: true,
    maxDistance: 120,
    loop: true,
  },
  {
    // The last footfall when the player stops, in place of a normal take.
    id: event("audio.step.stone_stop"),
    bus: "sfx",
    variants: [asset("audio.step.stone_stop_ccby")],
    gainDb: -4,
    pitchJitterCents: 40,
    spatial: true,
    maxDistance: 22,
    loop: false,
  },
  {
    id: event("audio.step.gravel_stop"),
    bus: "sfx",
    variants: [asset("audio.step.gravel_stop_ccby")],
    gainDb: -6,
    pitchJitterCents: 40,
    spatial: true,
    maxDistance: 22,
    loop: false,
  },
  {
    id: event("audio.surface.wood_metal_walk"),
    bus: "ambience",
    variants: [asset("audio.ambience.wood_metal_cc0_bed")],
    gainDb: -18,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  // Field recordings from radio aporee (Public Domain Mark 1.0): the wind beds
  // the plateau actually sits under, a sand-storm take, a whistling edge, and a
  // hydrophone buried in sand so the ground itself moves.
  {
    id: event("audio.ambience.wind_strong"),
    bus: "ambience",
    variants: [asset("audio.ambience.wind_strong_pd")],
    gainDb: -12,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.wind_whistle"),
    bus: "ambience",
    variants: [asset("audio.ambience.wind_whistle_pd")],
    gainDb: -20,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.sand_wind"),
    bus: "ambience",
    variants: [asset("audio.ambience.sand_wind_pd")],
    gainDb: -22,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.dawn_desert"),
    bus: "ambience",
    variants: [asset("audio.ambience.dawn_desert_pd")],
    gainDb: -18,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.steppe_insects"),
    bus: "ambience",
    variants: [asset("audio.ambience.steppe_insects_pd")],
    gainDb: -22,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  {
    id: event("audio.ambience.tent_flap"),
    bus: "ambience",
    variants: [asset("audio.ambience.tent_flap_pd")],
    gainDb: -18,
    pitchJitterCents: 0,
    spatial: false,
    maxDistance: 0,
    loop: true,
  },
  // Wood and metal, recorded in the field (batch 6, Public Domain Mark 1.0):
  // what a crate, a hatch, a scaffold pole and a survey tripod sound like.
  {
    id: event("audio.foley.wood.knock"),
    bus: "sfx",
    variants: [asset("audio.sfx.wood_knock_pd_v1"), asset("audio.sfx.wood_knock_pd_v2"), asset("audio.sfx.wood_knock_pd_v3")],
    gainDb: -9,
    pitchJitterCents: 70,
    spatial: true,
    maxDistance: 24,
    loop: false,
  },
  {
    id: event("audio.foley.wood.creak"),
    bus: "sfx",
    variants: [asset("audio.sfx.wood_creak_pd_v1"), asset("audio.sfx.wood_creak_pd_v2"), asset("audio.sfx.wood_creak_pd_v3")],
    gainDb: -12,
    pitchJitterCents: 40,
    spatial: true,
    maxDistance: 26,
    loop: false,
  },
  {
    id: event("audio.foley.timber.creak"),
    bus: "sfx",
    variants: [asset("audio.sfx.timber_creak_pd_v1"), asset("audio.sfx.timber_creak_pd_v2"), asset("audio.sfx.timber_creak_pd_v3")],
    gainDb: -14,
    pitchJitterCents: 30,
    spatial: true,
    maxDistance: 26,
    loop: false,
  },
  {
    id: event("audio.foley.metal.ring"),
    bus: "sfx",
    variants: [asset("audio.sfx.metal_ring_pd_v1"), asset("audio.sfx.metal_ring_pd_v2"), asset("audio.sfx.metal_ring_pd_v3")],
    gainDb: -18,
    pitchJitterCents: 60,
    spatial: true,
    maxDistance: 26,
    loop: false,
  },
  {
    id: event("audio.foley.metal.hit"),
    bus: "sfx",
    variants: [asset("audio.sfx.metal_hit_pd_v1"), asset("audio.sfx.metal_hit_pd_v2"), asset("audio.sfx.metal_hit_pd_v3"), asset("audio.sfx.metal_hit_pd_v4")],
    gainDb: -10,
    pitchJitterCents: 80,
    spatial: true,
    maxDistance: 26,
    loop: false,
  },
  {
    id: event("audio.foley.metal.pole"),
    bus: "sfx",
    variants: [asset("audio.sfx.metal_pole_pd_v1"), asset("audio.sfx.metal_pole_pd_v2"), asset("audio.sfx.metal_pole_pd_v3")],
    gainDb: -12,
    pitchJitterCents: 60,
    spatial: true,
    maxDistance: 24,
    loop: false,
  },
  {
    id: event("audio.foley.bucket"),
    bus: "sfx",
    variants: [asset("audio.sfx.bucket_pd_v1"), asset("audio.sfx.bucket_pd_v2")],
    gainDb: -10,
    pitchJitterCents: 70,
    spatial: true,
    maxDistance: 20,
    loop: false,
  },
  {
    id: event("audio.foley.chain"),
    bus: "sfx",
    variants: [asset("audio.sfx.chain_pd_v1"), asset("audio.sfx.chain_pd_v2")],
    gainDb: -12,
    pitchJitterCents: 60,
    spatial: true,
    maxDistance: 20,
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
  "desert_field",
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
