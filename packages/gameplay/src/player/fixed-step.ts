/**
 * Fixed-timestep accumulator.
 *
 * The controller was stepped with the frame's own delta, clamped to 0.1 s. On a
 * machine that renders at 60 fps that is the same thing as real time. On the
 * capture harness — a software rasteriser that draws the Giza level at about one
 * frame per second — it is not: every frame threw away all but the first tenth
 * of a second, so two seconds of held W moved the player 0.26 m instead of
 * several metres, and almost no footstep ever fired. A walk check reported an
 * empty step list and the audio agent went looking for the fault in the mixer.
 *
 * The lesson is the shape of the bug, not the number: **a clamp on dt silently
 * converts "slow" into "wrong"**. Simulation time must be the elapsed time, split
 * into steps the physics can take, however many that is.
 *
 * `MAX_STEPS` is the one deliberate exception, and it bounds a different thing:
 * after a stall (a tab in the background, a shader compile) catching up a whole
 * minute in one frame would move the player through walls. Two seconds of
 * catch-up per frame is enough for any renderer that is merely slow.
 */
export const FIXED_STEP_SECONDS = 1 / 60;

/** Two seconds of simulation in one frame, at most. */
export const MAX_STEPS = 120;

export interface StepPlan {
  /** How many fixed steps to take this frame. */
  readonly steps: number;
  /** What the accumulator holds afterwards, for the next frame. */
  readonly remaining: number;
  /** Seconds of elapsed time this frame did not simulate because of the cap. */
  readonly dropped: number;
}

/**
 * How many fixed steps a frame's elapsed time buys.
 *
 * A negative or non-finite delta contributes nothing rather than throwing: a
 * clock that goes backwards is a paused tab, not a reason to move the player.
 */
export const planSteps = (accumulated: number, deltaSeconds: number): StepPlan => {
  const delta = Number.isFinite(deltaSeconds) && deltaSeconds > 0 ? deltaSeconds : 0;
  const total = Math.max(0, accumulated) + delta;
  const wanted = Math.floor(total / FIXED_STEP_SECONDS);
  const steps = Math.min(wanted, MAX_STEPS);
  const remaining = total - steps * FIXED_STEP_SECONDS;
  const dropped = (wanted - steps) * FIXED_STEP_SECONDS;
  return { steps, remaining, dropped };
};
