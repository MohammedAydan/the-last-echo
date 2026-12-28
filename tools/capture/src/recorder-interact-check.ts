/**
 * End-to-end interaction check for the recorder's stations.
 *
 * The player is placed with setView instead of walked: at 2 fps with a clamped
 * dt a real walk crawls, and the point of this check is the interaction path,
 * not the walking. Everything after placement is real: a real keydown for E,
 * the interaction runtime's own prompt and pick, the registered station handler,
 * the audio event it plays, and the feedback the panel shows.
 *
 * Run: pnpm recorder:interact
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

interface RecorderSnapshot {
  readonly lastFeedback: string;
  readonly recorder: { readonly state: string; readonly clips: readonly unknown[] };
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

  const standAt = async (
    position: readonly [number, number, number],
    yaw: number,
    expected: string,
  ): Promise<string | null> => {
    await page.evaluate(
      (args) => {
        window.__ECHO_PLAYER__!.setView(args.position, args.yaw, 0);
      },
      { position, yaw },
    );
    // The interaction runtime evaluates on the engine's update, which is slow
    // here; poll for the prompt instead of sleeping a guessed time.
    // Wait for the prompt to become the station we are standing at, not just
    // any prompt: the previous station's prompt lingers until the next update.
    await page
      .waitForFunction((id) => window.__ECHO_INTERACTION__?.prompt()?.interactionId === id, expected, { timeout: 30_000 })
      .catch(() => undefined);
    return page.evaluate(() => window.__ECHO_INTERACTION__?.prompt()?.interactionId ?? null);
  };

  try {
    await page.goto(`${DEFAULT_URL}?capture=1&level=test/ECHO_PUZZLES.level.json`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_RECORDER__ !== undefined, undefined, { timeout: 30_000 });
    await page.waitForFunction(() => window.__ECHO_PLAYER__?.setView !== undefined, undefined, { timeout: 15_000 });
    await page.evaluate(async () => {
      await window.__ECHO_AUDIO__!.unlock();
    });
    await page.waitForFunction(() => (window.__ECHO_AUDIO__?.snapshot().decodedAssets ?? 0) >= 10, undefined, {
      timeout: 25_000,
    });

    // 1. The calibration wall.
    const wallPrompt = await standAt([6, 0, -0.4], 0, "puzzle_wall_calibration");
    const before = (await page.evaluate(() => window.__ECHO_RECORDER__!.snapshot())) as RecorderSnapshot;
    await page.keyboard.press("KeyE");
    await page
      .waitForFunction(
        () => {
          const snapshot = window.__ECHO_RECORDER__!.snapshot() as { lastFeedback: string };
          return snapshot.lastFeedback.includes("الجدار");
        },
        undefined,
        { timeout: 20_000 },
      )
      .catch(() => undefined);
    const afterWall = (await page.evaluate(() => window.__ECHO_RECORDER__!.snapshot())) as RecorderSnapshot;
    const wallPulses = await page.evaluate(
      () => window.__ECHO_AUDIO__!.snapshot().lastEvents.filter((event) => event.eventId === "audio.puzzle.pulse").length,
    );
    const wallSounds = await page.evaluate(() =>
      window.__ECHO_AUDIO__!.snapshot().lastEvents
        .filter((event) => event.eventId.startsWith("audio.foley."))
        .map((event) => event.eventId),
    );
    await page.screenshot({ path: resolve(REPORTS_DIR, "recorder-station.png") });

    // 2. The vessel table.
    const vesselPrompt = await standAt([0, 0, 4.6], 180, "puzzle_three_vessels");
    await page.keyboard.press("KeyE");
    await page
      .waitForFunction(
        () => {
          const snapshot = window.__ECHO_RECORDER__!.snapshot() as { lastFeedback: string };
          return snapshot.lastFeedback.includes("ضربت");
        },
        undefined,
        { timeout: 20_000 },
      )
      .catch(() => undefined);
    const afterVessels = (await page.evaluate(() => window.__ECHO_RECORDER__!.snapshot())) as RecorderSnapshot;

    const summary = {
      wallPrompt,
      wallFeedbackBefore: before.lastFeedback,
      wallFeedbackAfter: afterWall.lastFeedback,
      wallPulses,
      wallSounds,
      vesselPrompt,
      vesselFeedbackAfter: afterVessels.lastFeedback,
      consoleErrors,
    };
    console.log(JSON.stringify(summary, null, 2));

    if (wallPrompt !== "puzzle_wall_calibration") failures.push(`wall prompt was ${String(wallPrompt)}`);
    if (!afterWall.lastFeedback.includes("الجدار")) failures.push("pressing E at the wall changed nothing");
    if (wallPulses < 1) failures.push("the wall pulse never reached the audio system");
    if (!wallSounds.includes("audio.foley.tools")) {
      failures.push(`the interaction sound did not fire: ${wallSounds.join(",") || "none"}`);
    }
    if (vesselPrompt !== "puzzle_three_vessels") failures.push(`vessel prompt was ${String(vesselPrompt)}`);
    if (!afterVessels.lastFeedback.includes("ضربت")) failures.push("pressing E at a vessel changed nothing");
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
