/**
 * Does a bed loop for a minute without a click at the wrap?
 *
 * The proof is a render, not a read: the runtime loops the same buffer through
 * Web Audio for 60 s offline, and the largest sample-to-sample jump at each wrap
 * is compared with the 99th percentile of the jumps inside the recording itself.
 * A wrap no worse than the material is inaudible; anything above it is a click.
 * Both the raw decoded buffer and the trimmed one are rendered, so the check
 * shows the defect as well as the fix.
 *
 * Run: pnpm audio:loop
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch, waitForReady } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

interface LoopProof {
  readonly assetId: string;
  readonly seconds: number;
  readonly samplesPerLoop: number;
  readonly wraps: number;
  readonly rawWrapDelta: number;
  readonly trimmedWrapDelta: number;
  readonly internalP99: number;
  readonly trimmedStartSamples: number;
  readonly trimmedEndSamples: number;
}

/** The beds that loop under the player for minutes at a time. */
const BEDS = [
  "audio.ambience.wind_desert_ccby",
  "audio.ambience.wind_strong_pd",
  "audio.ambience.sand_wind_pd",
  "audio.ambience.crickets_night_cc0",
  "audio.ambience.fire_camp_cc0",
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

    const proofs: LoopProof[] = [];
    for (const assetId of BEDS) {
      // Long enough for two wraps of that bed and no longer: rendering 150 s of
      // every bed at once is what crashed the renderer, and a longer render
      // proves nothing extra.
      const duration = (await page.evaluate((id) => window.__ECHO_AUDIO__!.loopDurationSec(id), assetId)) as number | null;
      const seconds = Math.min(120, Math.max(30, Math.ceil((duration ?? 30) * 2 + 4)));
      const proof = (await page.evaluate(
        (args) => window.__ECHO_AUDIO__!.loopProof(args.id, args.seconds),
        { id: assetId, seconds },
      )) as LoopProof | null;
      if (proof === null) {
        failures.push(`${assetId} could not be rendered`);
        continue;
      }
      proofs.push(proof);
    }
    await page.screenshot({ path: resolve(REPORTS_DIR, "loop-wrap.png") });

    console.log(JSON.stringify({ proofs, consoleErrors }, null, 2));

    for (const proof of proofs) {
      if (proof.wraps < 2) failures.push(`${proof.assetId}: only ${proof.wraps} wraps in ${proof.seconds}s, so the loop was not proven`);
      if (!(proof.trimmedWrapDelta <= proof.internalP99)) {
        failures.push(
          `${proof.assetId}: wrap jump ${proof.trimmedWrapDelta.toFixed(5)} exceeds the material's own p99 ${proof.internalP99.toFixed(5)}`,
        );
      }
    }
    // The defect must be visible too, or the fix proves nothing.
    const audibleBefore = proofs.filter((proof) => proof.rawWrapDelta > proof.internalP99 * 1.5);
    if (proofs.length > 0 && audibleBefore.length === 0) {
      failures.push("no bed showed a raw wrap click, so this check cannot show the fix working");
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
