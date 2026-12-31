/**
 * End-to-end walk-bed check.
 *
 * A bed is not "configured", it is heard while moving. The check stands the
 * player on the test course's wooden platform, walks with a real key, and reads
 * the audio runtime's own walk-bed voice; then it walks on sand, which has no
 * recorded loop, and expects the bed to be gone.
 *
 * Run: pnpm walk:check
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

interface WalkBed {
  readonly eventId: string;
  readonly assetId: string;
  readonly surface: string;
  readonly playing: boolean;
  readonly gain: number;
}

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({
    // A software-rendered frame is slow: at 1280x720 the page runs at 1-2 fps,
    // dt is clamped at 0.1 s, and two seconds of walking is a tenth of a metre.
    // A walk bed needs frames, not pixels.
    width: 480,
    height: 360,
    extraArgs: ["--autoplay-policy=no-user-gesture-required"],
    muteAudio: false,
  });
  const failures: string[] = [];

  try {
    await page.goto(`${DEFAULT_URL}?capture=1&level=test/TEST_COURSE.level.json`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_AUDIO__ !== undefined, undefined, { timeout: 30_000 });
    await page.evaluate(async () => {
      await window.__ECHO_AUDIO__!.unlock();
    });
    await page.waitForFunction(() => (window.__ECHO_AUDIO__?.snapshot().decodedAssets ?? 0) > 5, undefined, {
      timeout: 25_000,
    });

    // On the wooden platform: a surface with a recorded walk loop.
    // The platform is 2.5 m wide, so this walk stays on it: a long walk would
    // step off and the bed would (correctly) leave with the wood.
    await page.evaluate(() => window.__ECHO_PLAYER__!.setView([2.05, 0.95, -3.1], -90, 0));
    await page.waitForTimeout(600);
    const platformStart = await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot().position);
    await page.keyboard.down("KeyW");
    // The bed comes up on the first footfall of the surface, so poll for it
    // instead of guessing how long a step takes at this frame rate.
    let onPlatform: WalkBed | null = null;
    for (let attempt = 0; attempt < 14 && onPlatform === null; attempt += 1) {
      await page.waitForTimeout(250);
      onPlatform = (await page.evaluate(() => window.__ECHO_AUDIO__!.walkBed())) as WalkBed | null;
    }
    const platformEnd = await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot().position);
    const platformWalked = Math.hypot(platformEnd[0] - platformStart[0], platformEnd[2] - platformStart[2]);
    if (platformWalked < 0.5) failures.push(`the harness is not walking: the player moved ${platformWalked.toFixed(2)} m, so this run cannot say whether footsteps are broken`);
    const platformSteps = await page.evaluate(() =>
      window.__ECHO_AUDIO__!.snapshot().lastEvents.filter((event) => event.eventId.startsWith("audio.step.")).map((event) => event.eventId),
    );
    await page.keyboard.up("KeyW");
    await page.waitForTimeout(200);
    await page.screenshot({ path: resolve(REPORTS_DIR, "walk-bed.png") });

    // Standing still: the bed leaves.
    await page.waitForTimeout(1500);
    const afterStopping = (await page.evaluate(() => window.__ECHO_AUDIO__!.walkBed())) as WalkBed | null;

    // Sand has no recorded loop, so no bed is invented for it.
    await page.evaluate(() => window.__ECHO_PLAYER__!.setView([0, 0, 6], 0, 0));
    await page.waitForTimeout(600);
    await page.keyboard.down("KeyW");
    let sandSteps: string[] = [];
    for (let attempt = 0; attempt < 16; attempt += 1) {
      await page.waitForTimeout(250);
      sandSteps = await page.evaluate(() =>
        window.__ECHO_AUDIO__!.snapshot().lastEvents.filter((event) => event.eventId.startsWith("audio.step.")).map((event) => event.eventId),
      );
      if (sandSteps.some((event) => event.startsWith("audio.step.sand"))) break;
    }
    const onSand = (await page.evaluate(() => window.__ECHO_AUDIO__!.walkBed())) as WalkBed | null;
    await page.keyboard.up("KeyW");

    const summary = {
      platformStart,
      platformWalked: Math.round(platformWalked * 100) / 100,
      onPlatform,
      platformSteps: [...new Set(platformSteps)],
      afterStopping,
      onSand,
      sandSteps: [...new Set(sandSteps)],
      consoleErrors,
    };
    console.log(JSON.stringify(summary, null, 2));

    if (onPlatform === null) failures.push("walking on the wooden platform produced no walk bed");
    else {
      if (onPlatform.eventId !== "audio.surface.wood_metal_walk") failures.push(`platform bed was ${onPlatform.eventId}`);
      if (!onPlatform.playing) failures.push("the platform bed was not playing");
      if (!(onPlatform.gain > 0)) failures.push("the platform bed was silent");
    }
    if (!platformSteps.some((event) => event.startsWith("audio.step.wood"))) {
      failures.push(`the platform did not report wood footsteps: ${platformSteps.join(",") || "none"}`);
    }
    if (afterStopping !== null) failures.push("the bed kept playing after the player stopped");
    if (onSand !== null) failures.push(`sand has no walk loop but a bed played: ${onSand.eventId}`);
    if (!sandSteps.some((event) => event.startsWith("audio.step.sand"))) {
      failures.push(`the sand walk reported no sand footsteps: ${sandSteps.join(",") || "none"}`);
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
