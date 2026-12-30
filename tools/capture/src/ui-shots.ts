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
import { mkdirSync, writeFileSync } from "node:fs";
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
const locale = argument("locale", "ar");
/** Camera pose for a HUD frame: from, then look at, as "x,y,z". */
const from = argument("from", "");
const look = argument("look", "");
/** The loading screen exists only while the level is booting, so it is its own run. */
const loadingOnly = argument("loading", "0") === "1";
const loadingDelayMs = Number(argument("delay", "4000"));

/**
 * Every frame carries the facts that make it evidence rather than a picture:
 * the build it came from, the ground it stood on, where the camera was, and
 * what the runtime thought the post state was at the shutter. A frame without
 * these cannot be compared to another frame, because the camera conventions
 * changed under everyone once already (PR #145, eye derived from ground).
 */
type FrameRecord = {
  file: string;
  screen: string;
  locale: string;
  level: string;
  build: string;
  paused: boolean;
  /** How the post state was reached: a screen set through the UI state machine
   * is the overlay the player sees, but it does not freeze the world. */
  drivenVia: string;
  pose: { from: string; look: string } | null;
  viewport: { width: number; height: number };
  capturedAt: string;
};

const frames: FrameRecord[] = [];

const describe = async (
  page: { evaluate: (fn: () => Record<string, unknown>) => Promise<Record<string, unknown>> },
): Promise<{ build: string; paused: boolean }> => {
  const facts = await page.evaluate(() => {
    const meta = document.querySelector('meta[name="echo-build"]') as HTMLMetaElement | null;
    const player = (window as unknown as Record<string, any>)["__ECHO_PLAYER__"];
    let paused = document.body.dataset["echoPaused"] === "true";
    try {
      if (typeof player?.isPaused === "boolean") paused = player.isPaused;
    } catch {
      /* the pause state falls back to the DOM flag */
    }
    const stamped = meta?.content ?? "unknown";
    return { build: stamped, paused };
  });
  // The page stamps a build marker, but the authoritative commit is the one CI
  // ran from: prefer it so a frame can never claim the wrong revision.
  const fromCi = process.env["GITHUB_SHA"]?.slice(0, 7) ?? "";
  const build = fromCi !== "" ? fromCi : String(facts["build"]);
  return { build, paused: facts["paused"] === true };
};

const record = (file: string, screen: string, facts: { build: string; paused: boolean }): void => {
  frames.push({
    file,
    screen,
    locale,
    level,
    build: facts.build,
    paused: facts.paused,
    drivenVia: "ui-state-machine",
    pose: from !== "" && look !== "" ? { from, look } : null,
    viewport: { width, height },
    capturedAt: new Date().toISOString(),
  });
};

const writeManifest = (): string => {
  const path = resolve(REPORTS_DIR, `${prefix}-manifest.json`);
  writeFileSync(path, `${JSON.stringify({ level, locale, frames }, null, 2)}\n`, "utf8");
  console.log(`manifest -> ${path}`);
  return path;
};

/**
 * The HUD's status line is a developer readout — level id, frame counter and
 * recorder state — and it is on by default in the shipped game. A frame with an
 * internal state string in the corner is the same class as a frame without its
 * eye height: it cannot be shown to anyone. It is cleared here rather than
 * removed from the UI, because that line is a real screen element the owner has
 * not signed off on changing.
 */
const clearDebugLine = async (page: { evaluate: (fn: () => void) => Promise<unknown> }): Promise<void> => {
  await page.evaluate(() => {
    for (const line of Array.from(document.querySelectorAll(".e-hud__line"))) {
      line.textContent = "";
    }
  });
};

/**
 * Clear the debug line, freeze, capture, resume.
 *
 * The freeze is a workaround for a capture wall, not a rendering choice: a
 * software rasteriser is saturated by the render loop and will not hand the
 * compositor a frame while it is drawing, so the screenshot times out with the
 * scene perfectly fine. This is exactly what failed when this tool was re-run
 * on the merged tree — `page.screenshot: Timeout 20000ms exceeded` with
 * "fonts loaded" and nothing after it.
 *
 * The frame captured is the last one the loop presented, which is the posed
 * frame. It changes when the scene is drawn, not what is drawn.
 */
const capture = async (
  page: {
    evaluate: (fn: () => void) => Promise<unknown>;
    screenshot: (options: { path: string; timeout: number }) => Promise<unknown>;
    waitForTimeout: (ms: number) => Promise<void>;
  },
  path: string,
): Promise<void> => {
  await clearDebugLine(page);
  await page.evaluate(() => {
    const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
    if (engine !== undefined) {
      engine.autoRender = false;
      engine.renderNextFrame = true;
    }
  });
  await page.waitForTimeout(400);
  await page.screenshot({ path, timeout: 90_000 });
  await page.evaluate(() => {
    const engine = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
    if (engine !== undefined) engine.autoRender = true;
  });
  await page.waitForTimeout(150);
};

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width, height });
  try {
    if (loadingOnly) {
      await page.goto(`${DEFAULT_URL}?capture=1&level=${level}`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(loadingDelayMs);
      const path = resolve(REPORTS_DIR, `${prefix}-loading.png`);
      await capture(page, path);
      console.log(`loading -> ${path}`);
      record(path, "loading", await describe(page));
      writeManifest();
      return;
    }
    await page.goto(`${DEFAULT_URL}?capture=1&level=${level}`, { waitUntil: "domcontentloaded" });
    const bootMs = await waitForReady(page);
    console.log(`ready in ${bootMs} ms`);
    await page.waitForTimeout(1200);
    await page.evaluate(() => document.fonts.ready);
    if (from !== "" && look !== "") {
      const parse = (value: string): [number, number, number] => {
        const parts = value.split(",").map(Number);
        return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
      };
      const [fx, fy, fz] = parse(from);
      const [lx, ly, lz] = parse(look);
      await page.evaluate(([a, b, c, d, e, f]) => {
        const player = (window as unknown as Record<string, any>)["__ECHO_PLAYER__"];
        const yaw = (Math.atan2(-(d - a), -(f - c)) * 180) / Math.PI;
        const pitch = (Math.atan2(e - (b + 1.7), Math.hypot(d - a, f - c)) * 180) / Math.PI;
        player?.setView([a, b, c], yaw, pitch);
      }, [fx, fy, fz, lx, ly, lz]);
      await page.waitForTimeout(600);
    }

    for (const screen of screens) {
      await page.evaluate(([name, nextLocale]) => {
        const handle = (window as unknown as Record<string, any>)["__ECHO_UI__"];
        handle?.setLocale(nextLocale);
        handle?.setScreen(name);
      }, [screen, locale]);
      await page.waitForTimeout(600);
      const path = resolve(REPORTS_DIR, `${prefix}-${screen}.png`);
      await capture(page, path);
      console.log(`${screen} -> ${path}`);
      record(path, screen, await describe(page));
    }
    writeManifest();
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
