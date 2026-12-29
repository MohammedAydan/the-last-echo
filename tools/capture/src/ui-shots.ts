/**
 * Captures the interface, screen by screen, from the built runtime.
 *
 * The interface is part of the game, so it is photographed in the game: the same
 * page, the same canvas, the same DOM the player gets. Each frame is driven
 * through `window.__ECHO_UI__.setScreen`, which is the runtime's own state
 * machine, so a screenshot cannot show a screen the player cannot reach.
 *
 * Run: pnpm ui:shots [-- --level test/TEST_COURSE.level.json]
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch, waitForReady } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};

const level = argument("level", "test/TEST_COURSE.level.json");
const width = Number(argument("width", "1600"));
const height = Number(argument("height", "900"));
const screens = argument("screens", "title,menu,pause,settings,playing").split(",");
const prefix = argument("prefix", "ui");
/** The loading screen exists only while the level is booting, so it is its own run. */
const loadingOnly = argument("loading", "0") === "1";
const loadingDelayMs = Number(argument("delay", "4000"));

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width, height });
  try {
    if (loadingOnly) {
      await page.goto(`${DEFAULT_URL}?capture=1&level=${level}`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(loadingDelayMs);
      const path = resolve(REPORTS_DIR, `${prefix}-loading.png`);
      await page.screenshot({ path });
      console.log(`loading -> ${path}`);
      return;
    }
    await page.goto(`${DEFAULT_URL}?capture=1&level=${level}`, { waitUntil: "domcontentloaded" });
    const bootMs = await waitForReady(page);
    console.log(`ready in ${bootMs} ms`);
    await page.waitForTimeout(1200);
    for (const screen of screens) {
      await page.evaluate((name) => {
        const handle = (window as unknown as Record<string, any>)["__ECHO_UI__"];
        handle?.setScreen(name);
      }, screen);
      await page.waitForTimeout(600);
      const path = resolve(REPORTS_DIR, `${prefix}-${screen}.png`);
      await page.screenshot({ path });
      console.log(`${screen} -> ${path}`);
    }
    const errors = consoleErrors.filter((line) => !line.includes("favicon"));
    if (errors.length > 0) console.log(`console errors: ${errors.slice(0, 5).join(" | ")}`);
  } finally {
    await browser.close();
    server.stop();
  }
};

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
