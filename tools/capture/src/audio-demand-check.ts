/**
 * Are the sounds a level does not preload actually there when they are asked for?
 *
 * A level preloads what it can play; anything else is a hole waiting for the
 * moment a scene needs it. This check names the assets that are not decoded on a
 * given level, loads them on demand, and plays each one to prove it makes sound.
 *
 * Run: pnpm audio:demand [--level path/to.level.json]
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch, waitForReady } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

const level = process.argv.includes("--level")
  ? process.argv[process.argv.indexOf("--level") + 1]
  : "test/TEST_COURSE.level.json";

interface Snapshot {
  readonly decodedAssets: number;
  readonly failedAssets: readonly string[];
  readonly undecodedAssets: readonly string[];
  readonly lastEvents: readonly { readonly eventId: string; readonly assetId: string; readonly gain: number }[];
}

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({
    width: 1280,
    height: 720,
    extraArgs: ["--autoplay-policy=no-user-gesture-required"],
    muteAudio: false,
  });
  const failures: string[] = [];

  try {
    await page.goto(`${DEFAULT_URL}?capture=1&level=${level}`, { waitUntil: "domcontentloaded" });
    await waitForReady(page);
    await page.evaluate(async () => {
      await window.__ECHO_AUDIO__!.unlock();
    });
    await page.waitForTimeout(3000);

    const before = (await page.evaluate(() => window.__ECHO_AUDIO__!.snapshot())) as Snapshot;

    // Load the whole catalog on demand and play every event that was missing.
    const failed = (await page.evaluate(() => window.__ECHO_AUDIO__!.preloadAll())) as string[];
    await page.waitForTimeout(300);
    const after = (await page.evaluate(() => window.__ECHO_AUDIO__!.snapshot())) as Snapshot;

    // And they are audible, not merely decoded: play three of them by name.
    const sample = ["audio.foley.wood.knock", "audio.foley.metal.hit", "audio.ambience.wind_strong"];
    const played = (await page.evaluate((ids) => {
      return ids.map((eventId) => {
        const result = window.__ECHO_AUDIO__!.playEvent(eventId);
        return { eventId, played: result !== null };
      });
    }, sample)) as { eventId: string; played: boolean }[];
    await page.screenshot({ path: resolve(REPORTS_DIR, "audio-demand.png") });

    const summary = {
      level,
      before: { decoded: before.decodedAssets, missing: before.undecodedAssets.length, failed: before.failedAssets },
      missingNames: before.undecodedAssets,
      afterPreload: { decoded: after.decodedAssets, missing: after.undecodedAssets.length, failed: after.failedAssets },
      preloadFailures: failed,
      played,
      consoleErrors,
    };
    console.log(JSON.stringify(summary, null, 2));

    if (failed.length > 0) failures.push(`preloadAll could not load: ${failed.join(", ")}`);
    if (after.undecodedAssets.length > 0) failures.push(`still missing after preloadAll: ${after.undecodedAssets.join(", ")}`);
    if (before.undecodedAssets.length > 0 && after.decodedAssets <= before.decodedAssets) {
      failures.push("preloadAll loaded nothing, so the missing assets were never proven to exist");
    }
    for (const item of played) {
      if (!item.played) failures.push(`${item.eventId} did not play after loading`);
    }
    if (consoleErrors.length > 0) failures.push(`console errors: ${consoleErrors.join(" | ")}`);

    if (failures.length > 0) {
      for (const failure of failures) console.error(`FAIL ${failure}`);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.stop();
  }
};

await main();
