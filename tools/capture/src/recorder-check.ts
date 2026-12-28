/**
 * Recorder check: the core mechanic, driven through the real keyboard and the
 * real panel in the built game.
 *
 * It proves four things a unit test cannot: the recorder captured a clip from
 * sound the world was actually playing, playback reached the threat hook as a
 * decoy voice, the three puzzles accept the right answer, and the panel a deaf
 * player reads shows the same clue as the sound.
 *
 * Run: pnpm recorder:check
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

interface RecorderSnapshot {
  readonly recorder: {
    readonly state: string;
    readonly clips: readonly { readonly id: string; readonly peak: number; readonly echoDelayMs: number | null }[];
    readonly capacity: number;
  };
  readonly solved: readonly string[];
  readonly noises: readonly { readonly kind: string; readonly intensity: number; readonly decoy: boolean; readonly reason: string }[];
  readonly lastFeedback: string;
  readonly panelText: string;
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
    await page.goto(`${DEFAULT_URL}?capture=1&level=test/ECHO_PUZZLES.level.json`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 30_000 });
    await page.waitForFunction(() => window.__ECHO_RECORDER__ !== undefined, undefined, { timeout: 15_000 });
    await page.evaluate(async () => {
      await window.__ECHO_AUDIO__!.unlock();
    });
    await page.waitForFunction(() => (window.__ECHO_AUDIO__?.snapshot().decodedAssets ?? 0) >= 10, undefined, {
      timeout: 25_000,
    });

    // A pulse from a wall, so the recorder has something real to capture.
    await page.evaluate(() => {
      window.__ECHO_AUDIO__!.playEvent("audio.puzzle.pulse", { position: [0, 1, -2] });
    });
    await page.keyboard.press("KeyR");
    // Keep pulsing the wall while the take runs: the recorder must capture what
    // the world is playing during the take, not a sound from a minute ago.
    const pulseTimer = setInterval(() => {
      void page
        .evaluate(() => {
          window.__ECHO_AUDIO__!.playEvent("audio.puzzle.pulse", { position: [6, 1, -2] });
        })
        .catch(() => undefined);
    }, 500);
    // The software renderer runs at a few frames a second here, and the engine
    // clamps dt, so a four-second take takes far longer than four seconds of
    // wall clock. Poll instead of guessing a sleep.
    await page.waitForFunction(
      () => {
        const snapshot = window.__ECHO_RECORDER__!.snapshot() as { recorder: { clips: unknown[] } };
        return snapshot.recorder.clips.length > 0;
      },
      undefined,
      { timeout: 90_000 },
    );
    clearInterval(pulseTimer);
    const afterRecord = (await page.evaluate(() => window.__ECHO_RECORDER__!.snapshot())) as RecorderSnapshot;

    await page.evaluate(() => {
      window.__ECHO_RECORDER__!.playAtCrosshair();
    });
    await page.waitForTimeout(400);
    const afterPlay = (await page.evaluate(() => window.__ECHO_RECORDER__!.snapshot())) as RecorderSnapshot;

    const answers = await page.evaluate(() => {
      const api = window.__ECHO_RECORDER__!;
      const wrong = api.answer("three_vessels", "stone,clay,metal");
      const wall = api.answer("wall_calibration", "wall_c");
      const vessels = api.answer("three_vessels", "metal,clay,stone");
      const gate = api.answer("decoy_gate", "place_recording_at_decoy");
      const snapshot = api.snapshot() as { solved: readonly string[] };
      return { wrong, wall, vessels, gate, solved: snapshot.solved };
    });

    await page.screenshot({ path: resolve(REPORTS_DIR, "recorder-check.png") });

    const playbackNoise = afterPlay.noises.find((noise) => noise.reason === "playback");
    const summary = {
      clips: afterRecord.recorder.clips,
      capacity: afterRecord.recorder.capacity,
      echoDelayMs: afterRecord.recorder.clips[0]?.echoDelayMs ?? null,
      playbackNoise: playbackNoise ?? null,
      answers,
      panelHasPuzzleTitle: afterPlay.panelText.includes("معايرة الجدران"),
      panelHasDelayNumber: afterPlay.panelText.includes("140"),
      consoleErrors,
    };
    console.log(JSON.stringify(summary, null, 2));

    if (afterRecord.recorder.clips.length !== 1) failures.push(`captured ${afterRecord.recorder.clips.length} clips, expected 1`);
    if ((afterRecord.recorder.clips[0]?.peak ?? 0) <= 0) failures.push("the captured clip has zero peak: the mic path heard nothing");
    if (afterRecord.recorder.clips[0]?.echoDelayMs !== 140) {
      failures.push(`reflection measured as ${String(afterRecord.recorder.clips[0]?.echoDelayMs)}, expected 140 ms`);
    }
    if (playbackNoise === undefined) failures.push("playback emitted no noise for the threat");
    else {
      if (playbackNoise.kind !== "voice") failures.push(`playback noise kind is ${playbackNoise.kind}, expected voice`);
      if (!playbackNoise.decoy) failures.push("playback noise is not flagged as a decoy");
      if (playbackNoise.intensity < 0.4) failures.push(`playback intensity ${playbackNoise.intensity} is too quiet to attract anything`);
    }
    if (answers.wrong) failures.push("the wrong vessel order was accepted");
    if (!answers.wall || !answers.vessels || !answers.gate) failures.push("a correct puzzle answer was rejected");
    if (answers.solved.length !== 3) failures.push(`solved ${answers.solved.length} of 3 puzzles`);
    if (!summary.panelHasPuzzleTitle) failures.push("the panel does not show the puzzle title");
    if (!summary.panelHasDelayNumber) failures.push("the panel does not show the reflection delay as text");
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
