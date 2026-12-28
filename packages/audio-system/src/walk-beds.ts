/**
 * Walk beds: the continuous sound of moving over a surface.
 *
 * A footstep one-shot marks a footfall; a walk bed is what is under you the
 * whole time you move, and it is what separates a living scene from a dead one.
 * The bed only plays while the player is actually stepping: it fades in on the
 * first footfall of a surface and fades out once the steps stop, so standing
 * still is silent.
 */
import type { AudioEventId, SurfaceType } from "@echo/shared-contracts";

/** Surfaces with a recorded walk loop. A surface with no loop simply has no bed. */
export const WALK_BEDS: Readonly<Partial<Record<SurfaceType, AudioEventId>>> = {
  rubble: "audio.surface.rubble_walk" as AudioEventId,
  debris: "audio.surface.debris_walk" as AudioEventId,
  gravel: "audio.surface.gravel_walk" as AudioEventId,
  wood: "audio.surface.wood_metal_walk" as AudioEventId,
  metal: "audio.surface.wood_metal_walk" as AudioEventId,
};

/** How long the bed takes to come up, and how long it holds after the last step. */
export const WALK_BED_FADE_SECONDS = 0.35;
export const WALK_BED_HOLD_SECONDS = 0.7;

export const walkBedFor = (surface: SurfaceType): AudioEventId | undefined => WALK_BEDS[surface];

/**
 * Long beds that get a second voice half a loop later.
 *
 * A 23-29 s loop is audible as a repeat for anyone who stands still for a
 * minute. A second copy of the same bed, started at the halfway point and 6 dB
 * down, turns that repeat into a texture without adding a file.
 */
export const OFFSET_BED_EVENTS: ReadonlySet<string> = new Set([
  "audio.ambience.wind_open",
  "audio.ambience.wind_strong",
  "audio.ambience.sand_wind",
]);

/** How far down the second copy sits, in dB. */
export const OFFSET_BED_GAIN_DB = -6;

export const offsetVoicesFor = (eventId: string): number => (OFFSET_BED_EVENTS.has(eventId) ? 2 : 1);
