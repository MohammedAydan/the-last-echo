/**
 * End-to-end music check: does the game actually play the cues it says it does?
 *
 * Boots the puzzle level, unlocks the audio context, then reads the real music
 * voice. The discovery beat is triggered the way a player triggers it: stand at
 * the calibration wall and press E. Nightfall and the big reveal are the story
 * layer's own calls, so the check calls them the same way.
 *
 * Run: pnpm music:check
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

interface MusicState {
  readonly cue: string | null;
  readonly name: string | null;
  readonly loop: boolean;
  readonly reason: string;
  readonly playing: boolean;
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
  const state = async (): Promise<MusicState> =>
    (await page.evaluate(() => window.__ECHO_MUSIC__!.snapshot())) as MusicState;
  const music = async (): Promise<{ eventId: string | null; playing: boolean; gain: number }> =>
    (await page.evaluate(() => window.__ECHO_AUDIO__!.music())) as { eventId: string | null; playing: boolean; gain: number };

  try {
    await page.goto(`${DEFAULT_URL}?capture=1&level=test/ECHO_PUZZLES.level.json`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_MUSIC__ !== undefined, undefined, { timeout: 30_000 });
    await page.waitForFunction(() => window.__ECHO_PLAYER__?.setView !== undefined, undefined, { timeout: 15_000 });
    await page.evaluate(async () => {
      await window.__ECHO_AUDIO__!.unlock();
    });

    // 1. The level theme, actually sounding (not just scheduled).
    await page
      .waitForFunction(() => window.__ECHO_AUDIO__!.music().playing === true, undefined, { timeout: 25_000 })
      .catch(() => undefined);
    // The fade in is 0.6 s: read the gain after it, or every cue looks silent.
    await page.waitForTimeout(900);
    const atEntry = await state();
    const entryVoice = await music();

    // 2. The first trench discovery: stand at the wall, press E like a player.
    await page.evaluate(() => window.__ECHO_PLAYER__!.setView([6, 0, -0.4], 0, 0));
    await page
      .waitForFunction(
        () => window.__ECHO_INTERACTION__?.prompt()?.interactionId === "puzzle_wall_calibration",
        undefined,
        { timeout: 30_000 },
      )
      .catch(() => undefined);
    await page.keyboard.press("KeyE");
    await page
      .waitForFunction(() => window.__ECHO_MUSIC__!.snapshot().cue === "audio.music.tension_theme", undefined, {
        timeout: 20_000,
      })
      .catch(() => undefined);
    const atDiscovery = await state();
    const discoveryVoice = await music();

    // 3. Night falls while the discovery cue is still speaking: it queues, then
    // takes over when that cue ends. The discovery file is 43 s, so this is a
    // real handoff rather than a timer we typed in.
    const nightQueued = await page.evaluate(() => window.__ECHO_MUSIC__!.nightfall());
    const atQueued = await state();
    await page
      .waitForFunction(() => window.__ECHO_MUSIC__!.snapshot().cue === "audio.music.night_temple", undefined, {
        timeout: 75_000,
      })
      .catch(() => undefined);
    const atNight = await state();
    const nightVoice = await music();

    // 4. The big reveal queues behind the night cue. Cutting that cue short is
    // the same path as it ending, so the queue drains without a 53 s wait.
    const bigQueued = await page.evaluate(() => window.__ECHO_MUSIC__!.bigBeat());
    const atBigQueued = await state();
    await page.evaluate(() => window.__ECHO_AUDIO__!.stopMusic({ fadeSeconds: 0.1 }));
    await page
      .waitForFunction(() => window.__ECHO_MUSIC__!.snapshot().cue === "audio.music.desert_sanctuary", undefined, {
        timeout: 25_000,
      })
      .catch(() => undefined);
    await page.waitForTimeout(900);
    const atBigBeat = await state();
    const bigVoice = await music();
    await page.screenshot({ path: resolve(REPORTS_DIR, "music-check.png") });

    const summary = {
      atEntry,
      entryVoice,
      atDiscovery,
      discoveryVoice,
      nightQueued,
      atQueued,
      atNight,
      nightVoice,
      bigQueued,
      atBigQueued,
      atBigBeat,
      bigVoice,
      consoleErrors,
    };
    console.log(JSON.stringify(summary, null, 2));

    if (atEntry.cue !== "audio.music.desert_loop") failures.push(`level theme was ${String(atEntry.cue)}`);
    if (entryVoice.playing !== true) failures.push("the level theme never sounded");
    if (!(entryVoice.gain > 0)) failures.push("the level theme was scheduled at zero gain");
    if (atDiscovery.cue !== "audio.music.tension_theme") failures.push(`discovery cue was ${String(atDiscovery.cue)}`);
    if (discoveryVoice.playing !== true) failures.push("the discovery cue never sounded");
    if (!nightQueued) failures.push("nightfall was refused while the discovery cue played");
    if (atQueued.cue !== "audio.music.tension_theme") failures.push(`nightfall stacked instead of queuing: ${String(atQueued.cue)}`);
    if (atNight.cue !== "audio.music.night_temple") failures.push(`night cue was ${String(atNight.cue)}`);
    if (nightVoice.playing !== true) failures.push("the night cue never sounded");
    if (!bigQueued) failures.push("the big reveal was refused while the night cue played");
    if (atBigBeat.cue !== "audio.music.desert_sanctuary") failures.push(`big beat cue was ${String(atBigBeat.cue)}`);
    if (bigVoice.playing !== true) failures.push("the big reveal never sounded");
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
