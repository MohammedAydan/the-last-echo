/**
 * Where the boot's seconds go.
 *
 * The boot already marks its stages (`__ECHO_BOOT__`); this reads them back as
 * deltas so the answer is four numbers rather than "it takes 96 seconds".
 *
 * Run: npx tsx tools/capture/src/probe-boot.ts [--extra "&player=off"]
 */
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL } from "./paths.js";

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};
const extra = argument("extra", "");
const server = await startPreviewServer(DEFAULT_URL);
void server;
const { browser, page } = await launch({ width: 240, height: 135 });
const started = Date.now();
try {
  await page.goto(`${DEFAULT_URL}?capture=1&level=test/TEST_COURSE.level.json${extra}`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForFunction(() => (window as any).__ECHO_APP__?.state !== "booting", undefined, { timeout: 115_000 });
  const marks = await page.evaluate(`JSON.stringify(window.__ECHO_BOOT__ || null)`);
  const phases = await page.evaluate(`JSON.stringify(window.__ECHO_SCENE_PHASES__ || null)`);
  console.log(`total ${((Date.now() - started) / 1000).toFixed(1)}s marks=${marks}`);
  console.log(`scene phases=${phases}`);
} catch (error) {
  console.log(`failed at ${((Date.now() - started) / 1000).toFixed(1)}s: ${String(error).slice(0, 120)}`);
} finally {
  await browser.close();
}
