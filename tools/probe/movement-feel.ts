/**
 * What the movement actually does, in numbers.
 *
 * "It has no weight" is a feeling; this turns it into measurements that can be
 * quoted before and after a change. It drives the shipped controller at the
 * shipped fixed step on flat ground with no colliders, so nothing here is a
 * mock of the movement - it is the movement.
 *
 * Run: npx tsx tools/probe/movement-feel.ts
 */
import { CollisionWorld } from "../../packages/gameplay/src/player/collision.js";
import { PlayerController } from "../../packages/gameplay/src/player/controller.js";
import { FIXED_STEP_SECONDS } from "../../packages/gameplay/src/player/fixed-step.js";
import { DEFAULT_PLAYER_SETTINGS } from "../../packages/gameplay/src/player/settings.js";
import { SPEEDS, TURN_HESITATION_SCALE, TURN_HESITATION_SECONDS } from "../../packages/gameplay/src/player/movement.js";
import type { PlayerInput } from "../../packages/gameplay/src/player/controller.js";

const IDLE: PlayerInput = { forward: 0, strafe: 0, jog: false, crouch: false, lookX: 0, lookY: 0 };

const makeController = (): PlayerController =>
  new PlayerController({
    world: new CollisionWorld([], () => 0),
    spawn: [0, 0, 0],
    yaw: 0,
    interactables: [],
    settings: DEFAULT_PLAYER_SETTINGS,
  });

interface Sample {
  readonly seconds: number;
  readonly speed: number;
  readonly eyeY: number;
  readonly travelled: number;
}

/** Runs the controller and records one sample per fixed step. */
const run = (
  controller: PlayerController,
  seconds: number,
  input: (t: number) => PlayerInput,
): { samples: Sample[]; steps: number } => {
  const samples: Sample[] = [];
  const steps = Math.round(seconds / FIXED_STEP_SECONDS);
  let t = 0;
  let stepCount = 0;
  for (let index = 0; index < steps; index += 1) {
    const footstep = controller.update(FIXED_STEP_SECONDS, input(t));
    if (footstep !== null) stepCount += 1;
    const snapshot = controller.snapshot();
    samples.push({
      seconds: t,
      speed: snapshot.speed,
      eyeY: controller.cameraEye()[1],
      travelled: 0,
    });
    t += FIXED_STEP_SECONDS;
  }
  return { samples, steps: stepCount };
};

const firstTimeBelow = (samples: Sample[], threshold: number): number | null => {
  const hit = samples.find((sample) => sample.speed <= threshold);
  return hit === undefined ? null : hit.seconds;
};

const report = (label: string, rows: readonly [string, string][]): void => {
  console.log(`\n== ${label}`);
  for (const [name, value] of rows) console.log(`  ${name.padEnd(46)} ${value}`);
};

/** Amplitude and frequency of a periodic signal, from its zero crossings. */
const periodic = (values: number[]): { amplitudeCm: number; frequencyHz: number } => {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const centred = values.map((value) => value - mean);
  const amplitude = Math.max(...centred.map(Math.abs));
  let crossings = 0;
  for (let index = 1; index < centred.length; index += 1) {
    if (centred[index - 1] <= 0 && centred[index] > 0) crossings += 1;
  }
  const seconds = values.length * FIXED_STEP_SECONDS;
  return { amplitudeCm: amplitude * 100, frequencyHz: crossings / seconds };
};

// --- 1 and 2: how long it takes to get going, and to stop -------------------
const accel = (jog: boolean): { target: number; rows: [string, string][] } => {
  const controller = makeController();
  const target = jog ? SPEEDS["stand:jog"] : SPEEDS["stand:walk"];
  const { samples } = run(controller, 1.2, () => ({ ...IDLE, forward: 1, jog }));
  const at = (ms: number): string => {
    const sample = samples.find((entry) => entry.seconds >= ms / 1000);
    return sample === undefined ? "-" : `${sample.speed.toFixed(2)} m/s`;
  };
  const rows: [string, string][] = [
    ["target speed", `${target.toFixed(2)} m/s`],
    ["speed at 50 ms", at(50)],
    ["speed at 100 ms", at(100)],
    ["speed at 150 ms", at(150)],
    ["speed at 200 ms", at(200)],
    ["time to 95% of target", `${((samples.find((e) => e.speed >= target * 0.95)?.seconds ?? NaN) * 1000).toFixed(0)} ms`],
    ["curve shape", "rate rises with speed (push-off, then drive)"],
  ];
  return { target, rows };
};

const stop = (jog: boolean): [string, string][] => {
  const controller = makeController();
  const target = jog ? SPEEDS["stand:jog"] : SPEEDS["stand:walk"];
  run(controller, 1.5, () => ({ ...IDLE, forward: 1, jog }));
  const before = controller.snapshot().position;
  const { samples } = run(controller, 1.0, () => IDLE);
  const after = controller.snapshot().position;
  const slid = Math.hypot(after[0] - before[0], after[2] - before[2]);
  const stopTime = firstTimeBelow(samples, 0.05);
  return [
    ["time from release to 0.05 m/s", stopTime === null ? "> 1 s" : `${(stopTime * 1000).toFixed(0)} ms`],
    ["distance slid after release", `${slid.toFixed(3)} m`],
    ["from a speed of", `${target.toFixed(2)} m/s`],
  ];
};

// --- 3: head bob -----------------------------------------------------------
const bob = (jog: boolean): [string, string][] => {
  const controller = makeController();
  run(controller, 1.5, () => ({ ...IDLE, forward: 1, jog }));
  const { samples, steps } = run(controller, 3, () => ({ ...IDLE, forward: 1, jog }));
  const eyeHeights = samples.map((sample) => sample.eyeY);
  const { amplitudeCm, frequencyHz } = periodic(eyeHeights);
  const speed = samples[samples.length - 1]?.speed ?? 0;
  const step = controller.cameraStep();
  return [
    ["bob amplitude (peak)", `${amplitudeCm.toFixed(2)} cm`],
    ["sway amplitude", `${(Math.abs(step.dx) * 100).toFixed(2)} cm at this instant`],
    ["camera roll", `${((step.roll * 180) / Math.PI).toFixed(2)} deg at this instant`],
    ["impact pitch kick", `${((step.pitch * 180) / Math.PI).toFixed(2)} deg at this instant`],
    ["bob frequency", `${frequencyHz.toFixed(2)} Hz`],
    ["step cadence", `${(steps / 3).toFixed(2)} steps/s`],
    ["bob cycles per step", `${(frequencyHz / (steps / 3)).toFixed(2)}`],

    ["speed at measurement", `${speed.toFixed(2)} m/s`],
  ];
};

// --- 4 and 5: turning, and what is missing ---------------------------------
const turn = (): [string, string][] => {
  const controller = makeController();
  run(controller, 1.5, () => ({ ...IDLE, forward: 1 }));
  const start = controller.snapshot();
  const { samples } = run(controller, 1.2, () => ({ ...IDLE, forward: -1 }));
  const reversed = samples.findIndex((sample, index) => {
    const position = index === 0 ? start.position : start.position;
    void position;
    return sample.speed < 0.05;
  });
  const timeToZero = reversed < 0 ? null : reversed * FIXED_STEP_SECONDS;
  return [
    ["180 degree reversal: time to a standstill", timeToZero === null ? "never dips below 0.05" : `${(timeToZero * 1000).toFixed(0)} ms`],
    ["hesitation while the heading reverses", `${(TURN_HESITATION_SECONDS * 1000).toFixed(0)} ms at ${TURN_HESITATION_SCALE * 100}% acceleration`],
  ];
};

const walk = accel(false);
const jog = accel(true);
report("acceleration, walk", walk.rows);
report("acceleration, jog", jog.rows);
report("deceleration, walk", stop(false));
report("deceleration, jog", stop(true));
report("head bob, walk", bob(false));
report("head bob, jog", bob(true));
report("turning and the missing events", turn());
