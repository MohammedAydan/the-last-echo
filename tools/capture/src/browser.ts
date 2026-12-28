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
  // A container's /dev/shm is 64 MB by default, and Chrome's shared memory for
  // a software-rendered frame is bigger than that: without this the renderer
  // dies mid-frame on CI the way it does on a small box.
  "--disable-dev-shm-usage",
];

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
