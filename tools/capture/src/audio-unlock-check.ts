/**
 * Does the game make a sound for a player who never touches the mouse?
 *
 * A browser keeps the AudioContext suspended until it sees a gesture. The bug
 * this check exists for: unlocking only on a canvas click, which leaves a
 * keyboard player in silence. So the check starts the game, never clicks, presses
 * a key, and reads the context's own state.
 *
 * Run: pnpm audio:unlock
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  // The browser's own policy, not an override: Playwright asks Chrome to allow
  // autoplay by default, so the policy is set back to the one a real player gets.
  const { browser, page, consoleErrors } = await launch({
    width: 1280,
    height: 720,
    muteAudio: false,
    // Playwright asks Chrome to allow autoplay and mutes the device; both would
    // hide the very behaviour this check is about.
    ignoreDefaultArgs: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
    extraArgs: ["--autoplay-policy=document-user-activation-required"],
  });
  const failures: string[] = [];

  const gateVisible = async (): Promise<boolean> =>
    page.evaluate(() => {
      const gate = document.querySelector("#echo-audio-gate");
      if (gate === null) return false;
      return !gate.classList.contains("is-hidden");
    });
  const contextState = async (): Promise<string> =>
    page.evaluate(() => window.__ECHO_AUDIO__?.snapshot().contextState ?? "absent");

  try {
    await page.goto(`${DEFAULT_URL}?capture=1&level=test/TEST_COURSE.level.json`, { waitUntil: "domcontentloaded" });
    // The boot is what these waits are racing, and it is slower than the waits
    // were. Measured on the same runners: `ready` at 47,065 ms and 43,434 ms for
    // a level frame, and this check waits for the audio runtime to mount on top of
    // that. Thirty seconds was the Playwright default written out by hand, and on
    // 2026-12-31 it expired with nothing wrong in the page - the run that made
    // this fail also passed `audio:check` immediately before it.
    await page.waitForFunction(() => window.__ECHO_AUDIO__ !== undefined, undefined, { timeout: 150_000 });
    await page.waitForFunction(() => (window.__ECHO_AUDIO__?.snapshot().decodedAssets ?? 0) > 5, undefined, {
      timeout: 120_000,
    });
    await page.waitForTimeout(600);

    const before = await contextState();
    const gateBefore = await gateVisible();
    const unlocksBefore = await page.evaluate(() => window.__ECHO_AUDIO_GATE__?.unlocks() ?? -1);
    await page.screenshot({ path: resolve(REPORTS_DIR, "audio-gate-before.png") });

    // The whole point: a keyboard gesture, no mouse.
    await page.keyboard.press("KeyK");
    await page
      .waitForFunction(() => window.__ECHO_AUDIO__!.snapshot().contextState === "running", undefined, { timeout: 15_000 })
      .catch(() => undefined);
    await page.waitForTimeout(400);

    const after = await contextState();
    const gateAfter = await gateVisible();
    const unlocksAfter = await page.evaluate(() => window.__ECHO_AUDIO_GATE__?.unlocks() ?? -1);
    await page.screenshot({ path: resolve(REPORTS_DIR, "audio-gate-after.png") });

    const summary = { before, gateBefore, unlocksBefore, after, gateAfter, unlocksAfter, consoleErrors };
    console.log(JSON.stringify(summary, null, 2));

    // Headless Chrome does not enforce the autoplay policy the way a desktop
    // browser does, so the state assertion below can pass without a gesture.
    // What this check can prove is the fix itself: a keyboard gesture reaches
    // the gate and asks for sound, with no mouse involved.
    if (unlocksBefore !== 0) failures.push(`the gate was already unlocked before any gesture (${unlocksBefore})`);
    // The line is only correct if it matches the context: shown while suspended,
    // gone once sound is on. In headless the context may already be running.
    if (before !== "running" && !gateBefore) failures.push("the audio gate line was not shown while the context was not running");
    if (before === "running" && gateBefore) failures.push("the audio gate line was shown although sound was already on");
    if (unlocksAfter < 1) failures.push("a keypress never reached the audio gate: the keyboard path is still dead");
    if (after !== "running") failures.push(`the audio context was not running after the keypress (state ${after})`);
    if (gateAfter) failures.push("the audio gate line stayed on after the sound started");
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
