/**
 * Which sound an interaction makes.
 *
 * The interaction runtime fires `echo:interaction` with the id it just ran, so
 * one hook here gives every crate, ladder and tool its own sound without any of
 * those handlers knowing the audio system exists.
 *
 * The map is one row per interaction the levels actually place, grouped by the
 * behaviour the row has in `site/interactions.ts`. That grouping is not
 * cosmetic: it is what keeps a crate and a chest from drifting into two
 * different sounds, and it is why five tools are one line of the map rather
 * than five.
 *
 * Two rules the tests hold, in both directions, because a map can fail either
 * way and only one of them is loud:
 *
 *  - every interaction in every shipped level has a sound, or the player meets
 *    a silent crate;
 *  - every row here names an interaction a shipped level contains, or the map
 *    fills with entries for doors nobody has, which is what happened before:
 *    six rows for `open_door`, `open_hatch`, `read_map` and their like, while
 *    all twenty-five of the site's props were silent.
 *
 * `enter` plays when the interaction runs; `exit`, where there is one, plays
 * 450 ms later for things that close again.
 */
import type { AudioEventId } from "@echo/shared-contracts";

export interface InteractionSound {
  /** Played when the interaction starts. */
  readonly enter: AudioEventId;
  /** Played when it finishes, for things that close. */
  readonly exit?: AudioEventId;
}

const sound = (enter: string, exit?: string): InteractionSound => ({
  enter: enter as AudioEventId,
  ...(exit === undefined ? {} : { exit: exit as AudioEventId }),
});

/** One event, for the many interactions whose sound is the same thing happening. */
const one = (enter: string): InteractionSound => sound(enter);

const CRATE_CLOSES = sound("audio.foley.crate.open", "audio.foley.crate.close");
const LID = sound("audio.foley.wood.knock", "audio.foley.wood.creak");
const TOOL = one("audio.foley.tools");

export const INTERACTION_SOUNDS: Readonly<Record<string, InteractionSound>> = {
  // The recorder case and the three stations that answer to E in the test level.
  inspect_recorder_case: LID,
  puzzle_wall_calibration: one("audio.foley.tools"),
  puzzle_three_vessels: one("audio.foley.tools"),
  puzzle_decoy_gate: sound("audio.foley.metal.hit", "audio.foley.metal.ring"),

  // take: a tool lifted off the ground or off a bench.
  take_trowel: TOOL,
  take_trowel_floor: TOOL,
  take_hammer: TOOL,
  take_spade: TOOL,
  take_pickaxe: TOOL,

  // open: the lid is the sound. A crate's own recording where there is one, a
  // knocked-and-creaked wooden lid for a chest or a barrel, and the thing the
  // container is made of for a bucket or a basket.
  open_crate_supply: CRATE_CLOSES,
  open_crate_finds: CRATE_CLOSES,
  open_crate_military: CRATE_CLOSES,
  open_crate_plain_a: CRATE_CLOSES,
  open_crate_plain_b: CRATE_CLOSES,
  open_chest_trench: LID,
  open_barrel: LID,
  open_bucket_a: one("audio.foley.bucket"),
  open_bucket_b: one("audio.foley.bucket"),
  open_basket: one("audio.foley.cloth"),

  // use: the tool doing its job. The generator is a pull cord and then an
  // engine catching, which is the one use with two halves.
  //
  // STAND-IN: `audio.foley.gear` is a gear-shift recording, not an engine
  // starting. There is no generator-start take in the catalog and the generator
  // is the one use whose sound outlives the press, so this plays the closest
  // thing that exists. It is a place-holder, not a decision.
  use_generator: sound("audio.foley.chain", "audio.foley.gear"),
  use_crowbar: one("audio.foley.metal.pole"),
  // STAND-IN: the can waters the spoil, and the catalog has no water pour, so
  // this is sand sliding. It reads as damp earth because that is the only sound
  // there is for it today; a pour belongs in the catalog.
  use_watering_can: one("audio.foley.sand_slide"),
  use_broom: one("audio.foley.sand_slide"),

  // climb: the ladder takes the player's weight. The two leaning ladders are
  // timber and the two short ones are the wooden prop, and they sound it.
  climb_ladder_pit: one("audio.foley.timber.creak"),
  climb_ladder_trench: one("audio.foley.timber.creak"),
  climb_ladder_a: one("audio.foley.wood.creak"),
  climb_ladder_b: one("audio.foley.wood.creak"),

  // inspect: what the object is made of, once, when the player looks closely.
  inspect_plank: one("audio.foley.wood.knock"),
  inspect_compass: one("audio.foley.metal.ring"),
};

export const soundsForInteraction = (interactionId: string): InteractionSound | undefined =>
  INTERACTION_SOUNDS[interactionId];
