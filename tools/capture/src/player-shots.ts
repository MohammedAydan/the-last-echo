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
 * Four frames, and the choice of them is the point: one from the player's own
 * eyes looking down at their boots, one behind the figure on sand, one behind it
 * on the camp's trampled ground, one at the pit rim where there is something for
 * it to be measured against. A single frame of a figure in an empty field says
 * nothing about scale.
 */
const POSES: readonly Pose[] = [
  { name: "01-first-person-lookdown", position: [-2.5, 0, -7], yaw: 0, pitch: -62, mode: "first", walk: false },
  { name: "02-third-behind-arrival", position: [-2.5, 0, -7], yaw: 8, pitch: -6, mode: "third", walk: false },
  { name: "03-third-walking", position: [-4, 0, 2], yaw: 20, pitch: -8, mode: "third", walk: true },
  { name: "04-third-crouched", position: [-6.5, 0, 12], yaw: 140, pitch: -10, mode: "third", walk: false, crouch: true },
  { name: "05-third-at-the-pit", position: [11.5, 0, 0], yaw: 160, pitch: -12, mode: "third", walk: true },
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

    const shots: string[] = [];
    for (const pose of POSES.filter((entry) => only === "" || entry.name.includes(only))) {
      await page.evaluate(
        ([x, y, z, yaw, pitch, mode, walk, crouch]) => {
          const player = window.__ECHO_PLAYER__!;
          player.setMode(mode as "first" | "third");
          player.setView([x, y, z], yaw as number, pitch as number);
          player.setInput(walk === true ? { forward: 1, crouch: crouch === true } : crouch === true ? { crouch: true } : null);
        },
        [pose.position[0], pose.position[1], pose.position[2], pose.yaw, pose.pitch, pose.mode, pose.walk, pose.crouch === true] as const,
      );
      // Let the figure take a few steps so the frame is mid-stride, and let the
      // camera settle at its boom length.
      await page.waitForTimeout(pose.walk ? walkSeconds * 1000 : 700);
      const path = resolve(REPORTS_DIR, `${prefix}-${pose.name}.png`);
      // A software rasteriser can take half a minute to produce one frame at a
      // usable size; the default thirty-second screenshot timeout is a capture
      // limit, not a fault in the scene.
      await page.screenshot({ path, timeout: 90_000 });
      const snapshot = await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot());
      console.error(
        `shot ${pose.name}: position ${snapshot.position.map((v: number) => v.toFixed(2)).join(", ")} speed ${snapshot.speed.toFixed(2)} phase ${snapshot.phase.toFixed(2)}`,
      );
      shots.push(path);
    }
    // A walk that does not travel is the failure this whole file exists to catch.
    const travelled = await page.evaluate(async () => {
      const player = window.__ECHO_PLAYER__!;
      player.setMode("third");
      player.setView([-4, 0, 2], 20, -8);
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
