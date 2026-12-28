/**
 * Captures a set of viewpoints from the built runtime, so a person can see the
 * level as a place instead of reading a description of it.
 *
 * Run: pnpm shots [-- --level giza/GIZA_FIELD_BASE.level.json]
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
const prefix = argument("prefix", "giza");

interface Viewpoint {
  readonly name: string;
  readonly position: readonly [number, number, number];
  readonly lookAt: readonly [number, number, number];
  readonly pitch?: number;
}

const VIEWPOINTS: readonly Viewpoint[] = [
  { name: "camp-wide", position: [-2, 0, 14], lookAt: [5, 1.0, 2] },
  { name: "boulder", position: [3.5, 0, 6.5], lookAt: [9, 0.9, 1.5] },
  { name: "rock-cluster", position: [0, 0, 2], lookAt: [-7, 0.5, -4] },
  { name: "logs-and-horizon", position: [1, 0, 9], lookAt: [10, 0.3, -2] },
  { name: "survey-table", position: [2.2, 0, 8.5], lookAt: [2.0, 0.4, 6.0], pitch: -14 },
  { name: "low-angle", position: [6, 0, 8], lookAt: [-8, 2.0, -6], pitch: 2 },
];

const yawTo = (from: readonly [number, number, number], to: readonly [number, number, number]): number => {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  return (Math.atan2(-dx, -dz) * 180) / Math.PI;
};

const pitchTo = (from: readonly [number, number, number], to: readonly [number, number, number]): number => {
  const horizontal = Math.hypot(to[0] - from[0], to[2] - from[2]);
  return (Math.atan2(to[1] - (from[1] + 1.7), horizontal) * 180) / Math.PI;
};

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720 });

  try {
    await page.goto(`${DEFAULT_URL}?capture=1&level=${level}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 30_000 });
    await page.waitForFunction(() => window.__ECHO_PLAYER__ !== undefined, undefined, { timeout: 20_000 });
    // Let textures finish decoding and the shadow map settle.
    await page.waitForTimeout(2500);

    const shots: string[] = [];
    for (const viewpoint of VIEWPOINTS) {
      const yaw = yawTo(viewpoint.position, viewpoint.lookAt);
      const pitch = viewpoint.pitch ?? pitchTo(viewpoint.position, viewpoint.lookAt);
      await page.evaluate(
        ([x, y, z, yawDegrees, pitchDegrees]) => {
          window.__ECHO_PLAYER__!.setView([x, y, z], yawDegrees, pitchDegrees);
        },
        [viewpoint.position[0], viewpoint.position[1], viewpoint.position[2], yaw, pitch] as const,
      );
      await page.waitForTimeout(700);
      const path = resolve(REPORTS_DIR, `${prefix}-${viewpoint.name}.png`);
      await page.screenshot({ path });
      shots.push(path);
    }

    console.log(JSON.stringify({ level, shots, consoleErrors }, null, 2));
    if (consoleErrors.length > 0) process.exitCode = 1;
  } finally {
    await browser.close();
    server.stop();
  }
};

await main();
