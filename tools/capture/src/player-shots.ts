/**
 * Frames of the player, from where the player stands and from behind it.
 *
 * This exists because the body is the one thing in the project that cannot be
 * checked by a unit test: the rig's numbers can be asserted, but whether a
 * person reads as a person is a picture. Every frame is the game as built, not a
 * mock: the same level, the same camera, the same controller walking the figure.
 *
 * The viewport is a capture setting and it is printed with the frames, because a
 * viewport small enough to reach a usable frame rate on a software rasteriser is
 * small enough to look bad, and a frame whose size is unstated invites the
 * wrong conclusion either way.
 *
 * Run: pnpm shots:player [-- --width 640 --height 360 --level giza/GIZA_FIELD_BASE.level.json]
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};

const level = argument("level", "giza/GIZA_FIELD_BASE.level.json");
const width = Number(argument("width", "640"));
const height = Number(argument("height", "360"));
const prefix = argument("prefix", "player");
/** Only the poses whose name contains this, so a slow rasteriser can shoot one. */
const only = argument("only", "");
/** Seconds of walking before each walking frame, so the figure is mid-stride. */
const walkSeconds = Number(argument("walk-seconds", "1.6"));

interface Pose {
  readonly name: string;
  /** Feet position; the controller puts the eye above it. */
  readonly position: readonly [number, number, number];
  readonly yaw: number;
  readonly pitch: number;
  readonly mode: "first" | "third";
  /** Hold forward, so the frame is of a figure walking rather than standing. */
  readonly walk: boolean;
  /** Crouch, to show the squat the gait code produces. */
  readonly crouch?: boolean;
}

/**
 * The choice of frames is the point: one from the player's own eyes looking
 * down at their boots, one behind the figure on sand, one behind it on the
 * camp's trampled ground, one crouched, one at the pit rim where there is
 * something for it to be measured against, and one walking into a tent wall. A
 * single frame of a figure in an empty field says nothing about scale.
 *
 * The last one is the only frame that can show a collider at work, and it shows
 * it weakly: a figure beside a tent and a figure stopped by a tent look the
 * same. The number is the proof, and `tests/gameplay/wall-stop.test.ts` is where
 * it is asserted — this frame is what a person looks at to believe the number.
 */
const POSES: readonly Pose[] = [
  { name: "01-first-person-lookdown", position: [-2.5, 0, -7], yaw: 0, pitch: -62, mode: "first", walk: false },
  { name: "02-third-behind-arrival", position: [-2.5, 0, -7], yaw: 8, pitch: -6, mode: "third", walk: false },
  { name: "03-third-walking", position: [-4, 0, 2], yaw: 20, pitch: -8, mode: "third", walk: true },
  { name: "04-third-crouched", position: [-6.5, 0, 12], yaw: 140, pitch: -10, mode: "third", walk: false, crouch: true },
  { name: "05-third-at-the-pit", position: [11.5, 0, 0], yaw: 160, pitch: -12, mode: "third", walk: true },
  // Walking north into `tent_a`'s south face from 4 m out: 1.6 s of walking is
  // more than the gap, so the figure is against the canvas rather than short of
  // it, and the stop is the collider and not the clock.
  { name: "06-third-into-the-tent", position: [-10.2, 0, 10.4], yaw: 180, pitch: -6, mode: "third", walk: true },
];

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width, height });

  try {
    await page.goto(`${DEFAULT_URL}?capture=1&level=${level}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 120_000 });
    await page.waitForFunction(() => window.__ECHO_PLAYER__ !== undefined, undefined, { timeout: 30_000 });
    await page.waitForTimeout(1500);
    // The recorder panel belongs to the HUD, not to the figure.
    await page.evaluate(() => {
      for (const panel of Array.from(document.querySelectorAll(".recorder-panel"))) {
        (panel as HTMLElement).style.display = "none";
      }
    });

    // Poses are offsets from where the level puts the player, so the same set
    // works on the test course and on Giza. A pose written in absolute level
    // coordinates put the camera under the ground the first time it was run on a
    // level it was not written for, and the frame came back a black hill.
    const spawn = await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot().position);

    const shots: string[] = [];
    for (const pose of POSES.filter((entry) => only === "" || entry.name.includes(only))) {
      const at: readonly [number, number, number] = [
        spawn[0] + pose.position[0],
        pose.position[1],
        spawn[2] + pose.position[2],
      ];
      await page.evaluate(
        ([x, y, z, yaw, pitch, mode, walk, crouch]) => {
          const player = window.__ECHO_PLAYER__!;
          player.setMode(mode as "first" | "third");
          player.setView([x, y, z], yaw as number, pitch as number);
          player.setInput(walk === true ? { forward: 1, crouch: crouch === true } : crouch === true ? { crouch: true } : null);
        },
        [at[0], at[1], at[2], pose.yaw, pose.pitch, pose.mode, pose.walk, pose.crouch === true] as const,
      );
      // Let the figure take a few steps so the frame is mid-stride, and let the
      // camera settle at its boom length.
      await page.waitForTimeout(pose.walk ? walkSeconds * 1000 : 700);
      const path = resolve(REPORTS_DIR, `${prefix}-${pose.name}.png`);
      // Freeze, capture, resume. A software rasteriser is saturated by the
      // render loop and will not hand the compositor a frame while it is
      // drawing, so the screenshot times out with the scene perfectly fine. The
      // last presented frame stays on screen, which is the frame we want anyway.
      await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        if (engine !== undefined) {
          engine.autoRender = false;
          // One more frame, of the pose that was just set: freezing without this
          // captures whatever was on screen before the view changed.
          engine.renderNextFrame = true;
        }
      });
      await page.waitForTimeout(400);
      await page.screenshot({ path, timeout: 90_000 });
      await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        if (engine !== undefined) engine.autoRender = true;
      });
      await page.waitForTimeout(150);
      const snapshot = await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot());
      const view = await page.evaluate(() => {
        const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
        const camera = engine?.root?.findByName("player-camera");
        const p = camera?.getPosition?.();
        return p === undefined ? null : [Number(p.x.toFixed(2)), Number(p.y.toFixed(2)), Number(p.z.toFixed(2))];
      });
      console.error(`camera at ${JSON.stringify(view)} player at ${JSON.stringify(snapshot.position.map((v: number) => Number(v.toFixed(2))))}`);
      console.error(
        `shot ${pose.name}: position ${snapshot.position.map((v: number) => v.toFixed(2)).join(", ")} speed ${snapshot.speed.toFixed(2)} phase ${snapshot.phase.toFixed(2)}`,
      );
      shots.push(path);
    }
    // A walk that does not travel is the failure this whole file exists to catch.
    const travelled = await page.evaluate(async () => {
      const player = window.__ECHO_PLAYER__!;
      player.setMode("third");
      const here = player.snapshot().position;
      player.setView([here[0], 0, here[2]], 20, -8);
      const before = player.snapshot().position;
      player.setInput({ forward: 1 });
      await new Promise((done) => setTimeout(done, 2000));
      player.setInput(null);
      const after = player.snapshot().position;
      return Math.hypot(after[0] - before[0], after[2] - before[2]);
    });
    console.log(
      JSON.stringify(
        { level, width, height, walkSeconds, travelledMetresInTwoSeconds: Number(travelled.toFixed(2)), shots, consoleErrors },
        null,
        2,
      ),
    );
    if (travelled < 1) console.error(`FAIL the player travelled ${travelled.toFixed(2)} m in two seconds of held W`);
    if (consoleErrors.length > 0) process.exitCode = 1;
  } finally {
    await browser.close();
    server.stop();
  }
};

await main();
