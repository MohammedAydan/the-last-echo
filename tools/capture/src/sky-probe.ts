import { writeFileSync } from "node:fs";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";
import { launch } from "./browser.js";

/** Reads the sky state the scene reports and saves the spawn frame. */
const main = async (): Promise<void> => {
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720 });
  try {
    const startedAt = Date.now();
    await page.goto(`${DEFAULT_URL}?capture=1`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      () => window.__ECHO_APP__?.state === "ready" || window.__ECHO_APP__?.state === "error",
      undefined,
      { timeout: 120_000 },
    );
    const readyMs = Date.now() - startedAt;
    const start = await page.evaluate(() => window.__ECHO_APP__?.frameCount ?? 0);
    await page.waitForFunction((t) => (window.__ECHO_APP__?.frameCount ?? 0) >= t, start + 3, { timeout: 120_000 });
    const sky = await page.evaluate(() => (globalThis as { __ECHO_SKY__?: unknown }).__ECHO_SKY__ ?? null);
    const bootMarks = await page.evaluate(() => (globalThis as { __ECHO_BOOT__?: unknown }).__ECHO_BOOT__ ?? null);
    await page.screenshot({ path: `${REPORTS_DIR}/sky-after.png` });
    writeFileSync(`${REPORTS_DIR}/sky.json`, JSON.stringify({ sky, readyMs, bootMarks, consoleErrors }, null, 2));
    console.log(JSON.stringify({ sky, readyMs, bootMarks, consoleErrors: consoleErrors.slice(0, 3) }));
  } finally {
    await browser.close();
    server.stop();
  }
};
void main();
