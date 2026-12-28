/**
 * Opens the credits panel in the built runtime and photographs it, so the
 * release gate has a picture and not only a passing test.
 */
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";
import { launch, waitForReady } from "./browser.js";

const main = async (): Promise<void> => {
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720 });
  try {
    await page.goto(DEFAULT_URL, { waitUntil: "domcontentloaded" });
    const bootMs = await waitForReady(page);
    await page.waitForFunction(() => window.__ECHO_APP__?.state === "ready", undefined, { timeout: 240_000 });
    await page.keyboard.press("KeyC");
    await page.waitForFunction(() => document.getElementById("echo-credits")?.hidden === false, undefined, { timeout: 20_000 });
    await page.waitForFunction(
      () => (document.querySelectorAll("#echo-credits li").length ?? 0) > 0,
      undefined,
      { timeout: 20_000 },
    );
    const items = await page.evaluate(() => document.querySelectorAll("#echo-credits li").length);
    const sections = await page.evaluate(() =>
      [...document.querySelectorAll("#echo-credits h3")].map((heading) => heading.textContent ?? ""),
    );
    await page.screenshot({ path: `${REPORTS_DIR}/credits.png` });
    console.log(JSON.stringify({ bootMs, items, sections, consoleErrors: consoleErrors.slice(0, 3) }));
  } finally {
    await browser.close();
    server.stop();
  }
};

await main();
