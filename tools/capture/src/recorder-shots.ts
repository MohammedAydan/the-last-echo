/**
 * Screenshots of the recorder: armed mid-take, captured, and standing at a
 * puzzle station with its text clue. Visual evidence for the report.
 *
 * Run: pnpm recorder:shots
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page } = await launch({
    width: 1280,
    height: 720,
    extraArgs: ["--autoplay-policy=no-user-gesture-required"],
    muteAudio: false,
  });
  try {
    await page.goto(`${DEFAULT_URL}?capture=1&level=test/ECHO_PUZZLES.level.json`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_RECORDER__ !== undefined, undefined, { timeout: 30_000 });
    await page.evaluate(async () => {
      await window.__ECHO_AUDIO__!.unlock();
    });
    await page.waitForFunction(() => (window.__ECHO_AUDIO__?.snapshot().decodedAssets ?? 0) >= 10, undefined, {
      timeout: 25_000,
    });

    // Walk up to the middle wall so the station and its pulse are in frame.
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(2200);
    await page.keyboard.up("KeyW");
    await page.waitForTimeout(400);

    await page.evaluate(() => {
      window.__ECHO_AUDIO__!.playEvent("audio.puzzle.pulse", { position: [6, 1, -2] });
    });
    await page.keyboard.press("KeyR");
    await page.waitForTimeout(2500);
    await page.screenshot({ path: resolve(REPORTS_DIR, "recorder-recording.png") });

    const timer = setInterval(() => {
      void page
        .evaluate(() => {
          window.__ECHO_AUDIO__!.playEvent("audio.puzzle.pulse", { position: [6, 1, -2] });
        })
        .catch(() => undefined);
    }, 500);
    await page.waitForFunction(
      () => {
        const snapshot = window.__ECHO_RECORDER__!.snapshot() as { recorder: { clips: unknown[] } };
        return snapshot.recorder.clips.length > 0;
      },
      undefined,
      { timeout: 90_000 },
    );
    clearInterval(timer);
    await page.waitForTimeout(600);
    await page.screenshot({ path: resolve(REPORTS_DIR, "recorder-captured.png") });

    // Stand at the station and pulse it through the shared interaction runtime,
    // which is what E drives in the game.
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(900);
    await page.keyboard.up("KeyW");
    await page.waitForTimeout(300);
    const prompt = await page.evaluate(() => window.__ECHO_INTERACTION__?.prompt() ?? null);
    const interacted = await page.evaluate(() => window.__ECHO_INTERACTION__?.interact() ?? null);
    console.log(JSON.stringify({ prompt, interacted }));
    await page.waitForTimeout(1200);
    await page.screenshot({ path: resolve(REPORTS_DIR, "recorder-station.png") });
    const snapshot = (await page.evaluate(() => window.__ECHO_RECORDER__!.snapshot())) as {
      recorder: { clips: unknown[]; state: string };
      lastFeedback: string;
    };
    console.log(JSON.stringify({ clips: snapshot.recorder.clips.length, state: snapshot.recorder.state, lastFeedback: snapshot.lastFeedback }, null, 2));
  } finally {
    await browser.close();
    server.stop();
  }
};

await main();
