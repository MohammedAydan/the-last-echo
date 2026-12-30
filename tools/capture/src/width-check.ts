/**
 * Is the bed actually wide, or only described as wide?
 *
 * Width is a correlation number: two identical channels correlate at 1 and sit
 * as a point in the middle of the head. This renders a bed twice through Web
 * Audio, once straight and once through the widener, and compares the left/right
 * correlation and the side energy. The mono render is the control.
 *
 * Run: pnpm audio:width
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch, waitForReady } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

interface WidthProof {
  readonly assetId: string;
  readonly monoCorrelation: number;
  readonly widenedCorrelation: number;
  readonly monoSideRms: number;
  readonly widenedSideRms: number;
  readonly monoSumDropDb: number;
  readonly delayMs: number;
}

const BEDS = [
  "audio.ambience.wind_desert_ccby",
  "audio.ambience.sand_wind_pd",
  "audio.ambience.camp_murmur_arabic_cc0",
];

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
    await page.goto(`${DEFAULT_URL}?capture=1&level=test/TEST_COURSE.level.json`, { waitUntil: "domcontentloaded" });
    await waitForReady(page);
    await page.evaluate(async () => {
      await window.__ECHO_AUDIO__!.unlock();
    });

    const proofs: WidthProof[] = [];
    for (const assetId of BEDS) {
      const proof = (await page.evaluate((id) => window.__ECHO_AUDIO__!.widthProof(id, 8), assetId)) as WidthProof | null;
      if (proof === null) {
        failures.push(`${assetId} could not be rendered`);
        continue;
      }
      proofs.push(proof);
    }
    await page.screenshot({ path: resolve(REPORTS_DIR, "width.png") });
    console.log(JSON.stringify({ proofs, consoleErrors }, null, 2));

    for (const proof of proofs) {
      // A bed that vanishes on a laptop speaker is worse than a narrow one.
      if (!(proof.monoSumDropDb > -3)) {
        failures.push(`${proof.assetId}: mono sum drops ${proof.monoSumDropDb.toFixed(2)} dB, past the 3 dB limit`);
      }
      if (proof.monoCorrelation < 0.99) {
        failures.push(`${proof.assetId}: the straight render correlates at ${proof.monoCorrelation.toFixed(3)}, so the control is wrong`);
      }
      if (!(proof.widenedCorrelation < 0.95)) {
        failures.push(`${proof.assetId}: widened render still correlates at ${proof.widenedCorrelation.toFixed(3)}`);
      }
      if (!(proof.widenedSideRms > proof.monoSideRms * 10)) {
        failures.push(
          `${proof.assetId}: side energy ${proof.widenedSideRms.toFixed(5)} is not clearly above the mono ${proof.monoSideRms.toFixed(5)}`,
        );
      }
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
