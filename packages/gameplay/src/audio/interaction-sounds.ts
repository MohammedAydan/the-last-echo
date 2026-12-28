/**
 * Which sound an interaction makes.
 *
 * The interaction runtime fires `echo:interaction` with the id it just ran, so
 * one hook here gives every door, hatch, crate and case its own sound without
 * any of those handlers knowing the audio system exists.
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

export const INTERACTION_SOUNDS: Readonly<Record<string, InteractionSound>> = {
  inspect_recorder_case: sound("audio.foley.crate.open", "audio.foley.crate.close"),
  puzzle_wall_calibration: sound("audio.foley.tools"),
  puzzle_three_vessels: sound("audio.foley.tools"),
  puzzle_decoy_gate: sound("audio.foley.hatch.open", "audio.foley.hatch.close"),
  open_door: sound("audio.foley.door.wood_open", "audio.foley.door.wood_close"),
  open_tent_flap: sound("audio.foley.tent.flap_open", "audio.foley.tent.flap_close"),
  open_hatch: sound("audio.foley.hatch.open", "audio.foley.hatch.close"),
  open_crate: sound("audio.foley.crate.open", "audio.foley.crate.close"),
  read_map: sound("audio.foley.map"),
  read_note: sound("audio.foley.paper"),
};

export const soundsForInteraction = (interactionId: string): InteractionSound | undefined =>
  INTERACTION_SOUNDS[interactionId];
