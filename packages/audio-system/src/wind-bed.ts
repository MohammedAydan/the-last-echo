/**
 * The wind bed: the air the player is standing in.
 *
 * A first-person game is silent between footsteps unless something is always
 * there. The wind is that thing: it never stops, and it is the one ambience a
 * player can hear change without being told it changed.
 *
 * It is driven by exactly one thing: how fast the listener is actually moving.
 * Air pushed past the ears is louder than still air, so the bed comes up as the
 * player walks and drops when they stand. The parameter is the distance the
 * listener covered between two frames divided by the frame time, so it is the
 * game's own motion and not a timer or a noise source.
 *
 * The bed is also the loudest thing in the mix that never stops, which makes it
 * the one most able to bury a footstep. Its level is budgeted against the
 * footstep level and measured, not chosen by ear: see bed-level.ts.
 */
/**
 * The events that are wind.
 *
 * Membership is what the speed modulation and the level budget both act on, so
 * a layer left out is a layer that stays at a fixed level over the footsteps.
 * A test holds the set and the ambience profiles together in both directions.
 */
export const WIND_BED_EVENTS: ReadonlySet<string> = new Set([
  "audio.ambience.wind_open",
  "audio.ambience.wind_gust",
  "audio.ambience.wind_strong",
  "audio.ambience.wind_whistle",
  "audio.ambience.sand_wind",
]);

export const isWindBedEvent = (eventId: string): boolean => WIND_BED_EVENTS.has(eventId);

/**
 * The speed the wind reaches its ceiling at: the walk, and nothing else.
 *
 * It is a parameter and not a constant here, because the number belongs to the
 * movement code. This file used to carry `WIND_SPEED_FULL_MPS = 2.6` and a test
 * that compared it to `SPEEDS["stand:walk"]`: when the walk became 1.5 m/s the
 * test failed and the bed kept a ceiling nobody could reach, which is a guard
 * that only fails the person who fixes the movement. The reference is passed in
 * from the one place that knows it, and these functions never learn its value.
 *
 * The ceiling is the walk and not the jog because the ceiling is where the level
 * budget is spent: a bed may not come within six dB of a footstep, the budget is
 * measured at the speed a player spends the level at, and a jog may not push the
 * bed back over that line. Above the walk the wind simply does not get louder.
 */

/** How far the bed drops when the player stands still, in dB. */
export const WIND_REST_DB = -6;

/**
 * Smoothing for the measured speed, as a half-life.
 *
 * A frame's distance is noisy (a step of the bob, a dropped frame, a frame spent
 * against a wall), and the wind follows the ear's own averaging rather than the
 * frame's. A quarter of a second is slow enough to smooth a stutter and fast
 * enough that starting to walk is heard as starting to walk.
 */
export const WIND_SPEED_HALF_LIFE_SECONDS = 0.25;

/** 0 at rest, 1 at the reference speed, clamped outside. */
export const windSpeedFraction = (speedMps: number, fullSpeedMps: number): number => {
  if (!Number.isFinite(speedMps) || speedMps <= 0) return 0;
  if (!Number.isFinite(fullSpeedMps) || fullSpeedMps <= 0) return 1;
  return Math.min(1, speedMps / fullSpeedMps);
};

/**
 * The bed's gain in dB for a speed: WIND_REST_DB standing still, 0 at the
 * reference speed and above.
 */
export const windSpeedGainDb = (speedMps: number, fullSpeedMps: number): number =>
  WIND_REST_DB * (1 - windSpeedFraction(speedMps, fullSpeedMps));

/**
 * The listener's speed, smoothed.
 *
 * A teleport (a spawn, a level load) reads as one enormous frame; the gain is
 * clamped by windSpeedFraction, so the worst it can do is put the bed at its
 * ceiling for a moment, which is also what a real gust does.
 */
export const windSpeedMps = (
  currentMps: number,
  previous: readonly [number, number, number] | null,
  next: readonly [number, number, number],
  deltaSeconds: number,
): number => {
  if (previous === null || deltaSeconds <= 0) return currentMps;
  const moved = Math.hypot(next[0] - previous[0], next[1] - previous[1], next[2] - previous[2]);
  const measured = moved / deltaSeconds;
  const alpha = 1 - Math.pow(0.5, deltaSeconds / WIND_SPEED_HALF_LIFE_SECONDS);
  return currentMps + (measured - currentMps) * alpha;
};
