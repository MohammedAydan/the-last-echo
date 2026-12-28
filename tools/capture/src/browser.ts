/**
 * Chrome launcher shared by the smoke test and the benchmark runner.
 *
 * The same flags work on Linux (software rendering under CI or a headless box)
 * and on Windows (real GPU). The renderer string is read back from WebGL and
 * travels with every report, so a software capture can never be mistaken for a
 * hardware benchmark.
 */
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { CHROME_PATH } from "./paths.js";

export interface LaunchOptions {
  readonly width?: number;
  readonly height?: number;
  readonly headed?: boolean;
  readonly chromePath?: string;
  /** Extra Chrome flags, e.g. the autoplay policy for an audio check. */
  readonly extraArgs?: readonly string[];
  /** Chrome mutes the audio device by default here; an audio check needs it unmuted. */
  readonly muteAudio?: boolean;
  /** Default flags to drop, e.g. the autoplay override when the check is about autoplay. */
  readonly ignoreDefaultArgs?: readonly string[];
}

const LAUNCH_ARGS = [
  "--no-sandbox",
  "--disable-gpu-sandbox",
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
  "--hide-scrollbars",
  "--mute-audio",
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows",
  // A container's /dev/shm is 64 MB by default and a software-rendered frame is
  // bigger than that: without this the renderer dies mid-frame on CI.
  "--disable-dev-shm-usage",
];

/**
 * How long a capture waits for the app to reach `ready`.
 *
 * Boot under the software renderer is not just slow, it moves: the same build
 * took 53.8 s on one run and did not finish inside 90 s on another, and the
 * upload of 148 MB of textures is the bulk of it. A fixed short wait turns that
 * into a mystery timeout in whichever tool ran second, so the wait is generous
 * and reports how long it actually took.
 */
export const BOOT_TIMEOUT_MS = 240_000;

/** Waits for the app to reach ready or error, and says how long it took. */
export const waitForReady = async (page: Page, timeout = BOOT_TIMEOUT_MS): Promise<number> => {
  const startedAt = Date.now();
  try {
    await page.waitForFunction(
      () => {
        const status = window.__ECHO_APP__;
        return status !== undefined && (status.state === "ready" || status.state === "error");
      },
      undefined,
      { timeout },
    );
  } catch (error) {
    const state = await page.evaluate(() => window.__ECHO_APP__?.state ?? "absent").catch(() => "unreadable");
    const elapsed = Date.now() - startedAt;
    throw new Error(
      `the app did not reach ready in ${elapsed} ms (state: ${String(state)}). ` +
        `Boot is texture upload bound under the software renderer; check the console errors before raising the wait. ` +
        `Cause: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return Date.now() - startedAt;
};

export interface LaunchedBrowser {
  readonly browser: Browser;
  readonly context: BrowserContext;
  readonly page: Page;
  readonly consoleErrors: string[];
}

export const launch = async (options: LaunchOptions = {}): Promise<LaunchedBrowser> => {
  const browser = await chromium.launch({
    executablePath: options.chromePath ?? CHROME_PATH,
    headless: options.headed !== true,
    ...(options.ignoreDefaultArgs === undefined ? {} : { ignoreDefaultArgs: [...options.ignoreDefaultArgs] }),
    args: [
      ...LAUNCH_ARGS.filter((flag) => options.muteAudio !== false || flag !== "--mute-audio"),
      ...(options.extraArgs ?? []),
    ],
  });
  const context = await browser.newContext({
    viewport: { width: options.width ?? 1280, height: options.height ?? 720 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(`pageerror: ${error.message}`));
  return { browser, context, page, consoleErrors };
};
