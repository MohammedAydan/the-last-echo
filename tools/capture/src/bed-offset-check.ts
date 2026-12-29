/**
 * Do the long beds really run two voices in the game?
 *
 * The field level's open-desert zone uses wind, storm and sand beds, which are
 * the three that repeat inside a minute. The check boots that level and reads the
 * audio runtime's own zone snapshot: the zone must be running more sources than
 * it has layers, because each long bed carries an offset copy 6 dB down.
 *
 * Run: pnpm audio:offset
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch, waitForReady } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

/**
 * The profile the field level ships its open-desert zone with.
 *
 * It was `desert_open` until #111 moved the level to `desert_field`, the same
 * open desert without the distant city, because the field level has no city on
 * its horizon and the city hum is the heaviest bed in the library. This check
 * still asked for the old name and had been failing on main ever since, unseen
 * because the capture checks run only on main.
 */
const DESERT_PROFILE = "desert_field";

interface Zone {
  readonly id: string;
  readonly profile: string;
  readonly weight: number;
  readonly playing: boolean;
  readonly voices: number;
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
    await page.goto(`${DEFAULT_URL}?capture=1&level=giza/GIZA_FIELD_BASE.level.json`, { waitUntil: "domcontentloaded" });
    await waitForReady(page);
    await page.evaluate(async () => {
      await window.__ECHO_AUDIO__!.unlock();
    });
    // Decoding a level's beds takes a moment; poll instead of guessing.
    let zones: Zone[] = [];
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await page.waitForTimeout(500);
      zones = (await page.evaluate(() => window.__ECHO_AUDIO__!.snapshot().zones)) as Zone[];
      if (zones.some((zone) => zone.voices > 0)) break;
    }
    const audioState = await page.evaluate(() => {
      const snapshot = window.__ECHO_AUDIO__!.snapshot();
      return { decodedAssets: snapshot.decodedAssets, failedAssets: snapshot.failedAssets, contextState: snapshot.contextState };
    });
    const desert = zones.find((zone) => zone.profile === DESERT_PROFILE);
    await page.screenshot({ path: resolve(REPORTS_DIR, "bed-offset.png") });

    const summary = { audioState, zones, desert, consoleErrors };
    console.log(JSON.stringify(summary, null, 2));

    if (desert === undefined) failures.push(`no ${DESERT_PROFILE} zone among ${zones.map((zone) => zone.profile).join(",")}`);
    else {
      if (!desert.playing) failures.push("the desert zone is not playing");
      // Three of its layers are long beds: each should be running two sources.
      if (desert.voices < 4) failures.push(`the desert zone runs ${desert.voices} sources, expected the long beds doubled`);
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
