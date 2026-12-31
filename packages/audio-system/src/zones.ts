/**
 * Audio zones: a space with its own ambience bed.
 *
 * A zone is a box or a sphere with a profile. Weight is 1 inside and fades to 0
 * over ZONE_FADE_METRES outside, so walking out of the tent blends the tent bed
 * into the open-desert bed instead of switching it off.
 */
import type { AudioZone, AudioZoneId, Vec3 } from "@echo/shared-contracts";

export const ZONE_FADE_METRES = 3;

/**
 * A zone's bed never opens to its full weight, even dead centre.
 *
 * The weight is how much of the space you are in, not how loud the space is:
 * the level of a bed is the profile's business. Ten percent down is the room
 * left for a zone to hand over to the next one without the two ever summing at
 * full level. The wind budget reads this constant too, so a change here moves
 * the measurement instead of quietly eating the margin over the footsteps.
 */
export const ZONE_WEIGHT_GAIN = 0.9;
/** Below this weight a zone is treated as absent and its sources are stopped. */
export const ZONE_SILENCE_WEIGHT = 0.02;

export const zoneCentre = (zone: AudioZone): Vec3 => zone.position ?? ([0, 0, 0] as Vec3);

/** Distance from the listener to the zone's surface, 0 when inside. */
export const zoneOutsideDistance = (zone: AudioZone, listener: Vec3): number => {
  const centre = zoneCentre(zone);
  const dx = Math.abs(listener[0] - centre[0]);
  const dy = Math.abs(listener[1] - centre[1]);
  const dz = Math.abs(listener[2] - centre[2]);
  if (zone.shape === "sphere") {
    const radius = zone.bounds[0] / 2;
    const distance = Math.hypot(dx, dy, dz);
    return Math.max(0, distance - radius);
  }
  const halfX = zone.bounds[0] / 2;
  const halfY = zone.bounds[1] / 2;
  const halfZ = zone.bounds[2] / 2;
  const outX = Math.max(0, dx - halfX);
  const outY = Math.max(0, dy - halfY);
  const outZ = Math.max(0, dz - halfZ);
  return Math.hypot(outX, outY, outZ);
};

const smoothstep = (edge0: number, edge1: number, value: number): number => {
  if (value <= edge0) return 0;
  if (value >= edge1) return 1;
  const t = (value - edge0) / (edge1 - edge0);
  return t * t * (3 - 2 * t);
};

/** 1 inside the zone, 0 beyond the fade band. */
export const zoneWeight = (zone: AudioZone, listener: Vec3): number => {
  const outside = zoneOutsideDistance(zone, listener);
  return 1 - smoothstep(0, ZONE_FADE_METRES, outside);
};

export interface ZoneMix {
  readonly id: AudioZoneId;
  readonly profile: string;
  readonly weight: number;
}

export const zoneMix = (zones: readonly AudioZone[], listener: Vec3): readonly ZoneMix[] =>
  zones
    .map((zone) => ({ id: zone.id, profile: zone.profile, weight: zoneWeight(zone, listener) }))
    .filter((mix) => mix.weight > ZONE_SILENCE_WEIGHT)
    .sort((a, b) => b.weight - a.weight);

/** The zone the player is most inside, or null in the open. */
export const dominantZone = (mixes: readonly ZoneMix[]): ZoneMix | null => mixes[0] ?? null;

/**
 * Frame-rate independent smoothing towards the target weight, so a bed fades
 * over roughly half a second regardless of frame rate.
 */
export const smoothWeight = (current: number, target: number, deltaSeconds: number, halfLifeSeconds = 0.35): number => {
  if (deltaSeconds <= 0) return current;
  const alpha = 1 - Math.pow(0.5, deltaSeconds / halfLifeSeconds);
  return current + (target - current) * alpha;
};
