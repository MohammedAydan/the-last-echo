/**
 * Captures the player's body from four sides while it walks.
 *
 * The body was built on a box with no browser, so its only evidence is a frame.
 * This tool boots the level, switches to third person with `V`, holds `W` so the
 * walk cycle is actually running, and shoots the figure from four angles with a
 * free camera placed around the player each time. The camera is free rather than
 * the player's own because the third-person camera sits behind the figure and
 * would only ever show its back.
 *
 * Every frame is stamped with the viewport it was shot at: a 480x360 frame is a
 * number, not evidence of what a figure looks like.
 *
 * Run: pnpm player:shots [-- --post 1 --width 1280 --height 720]
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};

const level = argument("level", "giza/GIZA_FIELD_BASE.level.json");
const prefix = argument("prefix", "player");
const postQuery = argument("post", "1") === "1" ? "&post=1" : "";
const width = Number(argument("width", "1280"));
const height = Number(argument("height", "720"));
/** How long the figure walks before the first frame, in milliseconds. */
const walkMs = Number(argument("walk", "1400"));

/** Mean luminance of the saved PNG, so a frame that rendered nothing is visible as a number. */
const measure = async (path: string): Promise<{ mean: number; stdev: number }> => {
  const { data, info } = await sharp(path).resize(160, 90, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const count = info.width * info.height;
  let sum = 0;
  let squares = 0;
  for (let index = 0; index < data.length; index += info.channels) {
    const luminance = 0.2126 * (data[index] ?? 0) + 0.7152 * (data[index + 1] ?? 0) + 0.0722 * (data[index + 2] ?? 0);
    sum += luminance;
    squares += luminance * luminance;
  }
  const mean = sum / count;
  return { mean: Math.round(mean * 10) / 10, stdev: Math.round(Math.sqrt(Math.max(0, squares / count - mean * mean)) * 10) / 10 };
};

interface Snapshot {
  readonly position: readonly [number, number, number];
  readonly yaw: number;
  readonly stance: string;
  readonly speed: number;
  readonly phase: number;
}

/**
 * Four angles around the figure, in degrees off its own facing. 0 stands in
 * front of it, 180 behind, 90 to its left.
 */
const ANGLES: readonly { readonly name: string; readonly degrees: number; readonly distance: number }[] = [
  { name: "front", degrees: 0, distance: 3.2 },
  { name: "three-quarter", degrees: 45, distance: 3.2 },
  { name: "side", degrees: 90, distance: 3.2 },
  { name: "back", degrees: 180, distance: 3.2 },
];

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width, height });

  try {
    await page.goto(`${DEFAULT_URL}?capture=1${postQuery}&level=${level}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 240_000 });
    await page.waitForFunction(() => window.__ECHO_PLAYER__ !== undefined, undefined, { timeout: 30_000 });
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      for (const panel of Array.from(document.querySelectorAll(".recorder-panel"))) {
        (panel as HTMLElement).style.display = "none";
      }
    });

    // Third person. Without it the camera sits in the figure's head and the body
    // is not drawn at all, which is how a capture of "the player" can contain no
    // player.
    await page.keyboard.press("KeyV");
    await page.waitForTimeout(400);

    // Walk, and keep walking for the whole capture: a figure standing still has
    // its legs at rest, which is not what this frame is for.
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(walkMs);

    const shots: string[] = [];
    for (const angle of ANGLES) {
      const snapshot = (await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot())) as Snapshot;
      const [x, y, z] = snapshot.position;
      const facing = snapshot.yaw + (angle.degrees * Math.PI) / 180;
      const eye: [number, number, number] = [x - Math.sin(facing) * angle.distance, y + 1.6, z - Math.cos(facing) * angle.distance];
      const target: [number, number, number] = [x, y + 1.0, z];
      const dx = target[0] - eye[0];
      const dy = target[1] - eye[1];
      const dz = target[2] - eye[2];
      const yaw = (Math.atan2(-dx, -dz) * 180) / Math.PI;
      const pitch = (Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI;
      await page.evaluate(
        ([px, py, pz, yawDegrees, pitchDegrees]) => {
          window.__ECHO_PLAYER__!.setViewFree([px, py, pz], yawDegrees, pitchDegrees);
        },
        eye.concat([yaw, pitch]) as [number, number, number, number, number],
      );
      await page.waitForTimeout(400);
      const path = resolve(REPORTS_DIR, `${prefix}-${angle.name}.png`);
      await page.screenshot({ path });
      const stats = await measure(path);
      console.error(
        `shot ${angle.name} at ${width}x${height}: mean ${stats.mean} stdev ${stats.stdev}, player at ` +
          `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)} speed ${snapshot.speed.toFixed(2)} stance ${snapshot.stance}`,
      );
      shots.push(path);
    }
    await page.keyboard.up("KeyW");

    console.log(JSON.stringify({ level, viewport: `${width}x${height}`, post: postQuery !== "", shots, consoleErrors }, null, 2));
    if (consoleErrors.length > 0) process.exitCode = 1;
    if (shots.length === 0) {
      console.error("no frame was written");
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.stop();
  }
};

await main();
