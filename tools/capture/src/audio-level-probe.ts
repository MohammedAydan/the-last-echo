/**
 * Boots one level and reports what the audio runtime did there: which ambience
 * zones are active, which reverb space they put the player in, how many assets
 * decoded, and which bed events are playing.
 *
 * Run: pnpm audio:probe --level giza/GIZA_FIELD_BASE.level.json
 */
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL } from "./paths.js";

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};

const level = argument("level", "giza/GIZA_FIELD_BASE.level.json");

const main = async (): Promise<void> => {
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ extraArgs: ["--autoplay-policy=no-user-gesture-required"], muteAudio: false });
  try {
    await page.goto(`${DEFAULT_URL}?capture=1&level=${level}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 90_000 });
    await page.evaluate(async () => {
      await window.__ECHO_AUDIO__!.unlock();
    });
    await page.waitForFunction(() => (window.__ECHO_AUDIO__?.snapshot().decodedAssets ?? 0) >= 20, undefined, {
      timeout: 90_000,
    });
    await page.waitForTimeout(2500);
    const snapshot = await page.evaluate(() => window.__ECHO_AUDIO__!.snapshot());
    console.log(
      JSON.stringify(
        {
          level,
          state: await page.evaluate(() => window.__ECHO_APP__?.state),
          entities: await page.evaluate(() => window.__ECHO_APP__?.entityCount),
          decodedAssets: snapshot.decodedAssets,
          failedAssets: snapshot.failedAssets,
          zones: snapshot.zones,
          windBed: snapshot.windBed,
          reverbSpace: snapshot.reverbSpace,
          reverbsLoaded: snapshot.reverbsLoaded,
          consoleErrors,
        },
        null,
        2,
      ),
    );
    if (snapshot.zones.length === 0) {
      console.error("FAIL no ambience zone became active");
      process.exitCode = 1;
    }
    if (snapshot.reverbsLoaded.length === 0) {
      console.error("FAIL no reverb loaded for the active space");
      process.exitCode = 1;
    }
    if (consoleErrors.length > 0) {
      console.error(`FAIL console errors: ${consoleErrors.join(" | ")}`);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.stop();
  }
};

await main();
