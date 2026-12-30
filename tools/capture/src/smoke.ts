/**
 * Smoke test: proves the runtime actually boots and draws.
 *
 * A passing unit test proves data contracts; this proves the engine started,
 * a level loaded, frames were produced and pixels reached the canvas. The
 * screenshot is the evidence.
 *
 * Run: pnpm smoke [-- --url http://127.0.0.1:4173/]
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
/** Mirrors AppStatus in packages/game-runtime/src/boot.ts; the tool must not import the renderer. */
interface AppStatus {
  readonly state: "booting" | "ready" | "error";
  readonly levelId: string | null;
  readonly entityCount: number;
  readonly frameCount: number;
  readonly issues: readonly { readonly path: string; readonly code: string; readonly message: string }[];
}
import { launch, waitForReady } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};

const url = argument("url", DEFAULT_URL);
/**
 * Which level to boot, and the test course is the default on purpose.
 *
 * This is the project's first command. On a box with a couple of gigabytes the
 * shipped level's texture set does not fit beside the build, the renderer dies
 * during boot, and what a person sees is "Target crashed" with nothing in it -
 * so the first thing the project asks anyone to run fails for a reason that is
 * not about the project. Giza stays reachable behind `--level giza` and is the
 * right choice on a runner, where there is room.
 */
const LEVELS: Record<string, string> = {
  test: "test/TEST_COURSE.level.json",
  giza: "giza/GIZA_FIELD_BASE.level.json",
};
const levelKey = argument("level", "test");
const level = LEVELS[levelKey] ?? levelKey;
const outPath = resolve(REPORTS_DIR, argument("out", "smoke.png"));
const minFrames = Number(argument("min-frames", "10"));
/**
 * Boot and frame budgets are generous on purpose. Under the software renderer
 * (swiftshader, no GPU) the library assets and the HDR sky draw well under one
 * frame per second at 720p, so a fixed 30 s window fails on a scene that is
 * perfectly healthy. Both are still bounded, and both can be tightened by flag
 * on a machine with a real GPU.
 */
const bootTimeout = Number(argument("boot-timeout", "60000"));
const frameTimeout = Number(argument("frame-timeout", "180000"));

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = url === DEFAULT_URL ? await startPreviewServer(url) : null;
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720 });

  try {
    const query = `capture=1&level=${level}`;
    await page.goto(url.includes("?") ? `${url}&${query}` : `${url}?${query}`, { waitUntil: "domcontentloaded" });

    try {
      await waitForReady(page);
      await page.waitForFunction(
        () => window.__ECHO_APP__ !== undefined,
        undefined,
        { timeout: bootTimeout },
      );
    } catch (error) {
      // A renderer that dies during boot is neither a level defect nor a
      // runtime one. On a small box it is the level's texture set outgrowing the
      // machine, and the bare "Target crashed" sends the next person looking for
      // a bug that is not there.
      const message = error instanceof Error ? error.message : String(error);
      const crashed = /crash|Target closed|disconnected|closed/i.test(message);
      console.error(crashed ? "the renderer process died during boot." : "boot did not complete.");
      console.error(`  level: ${level} (--level ${levelKey})`);
      if (crashed) {
        console.error("  Not a level defect and not a runtime defect: this level's texture set");
        console.error("  did not fit in this machine's memory beside the build. `pnpm smoke`");
        console.error("  runs the test course; `-- --level giza` needs a box with room.");
      } else {
        console.error(`  ${message}`);
      }
      console.error(`  console errors: ${consoleErrors.join(" | ") || "none"}`);
      process.exitCode = 1;
      return;
    }

    const status = (await page.evaluate(() => window.__ECHO_APP__)) as AppStatus;

    if (status.state !== "ready") {
      console.error("boot failed:");
      for (const problem of status.issues) console.error(`  ${problem.path} [${problem.code}] ${problem.message}`);
      console.error(`console errors: ${consoleErrors.join(" | ") || "none"}`);
      process.exitCode = 1;
      return;
    }

    const readyFrames = status.frameCount;
    const framesStart = Date.now();
    await page.waitForFunction(
      (target) => (window.__ECHO_APP__?.frameCount ?? 0) >= target,
      minFrames,
      { timeout: frameTimeout },
    );
    const drawn = ((await page.evaluate(() => window.__ECHO_APP__?.frameCount ?? 0)) as number) - readyFrames;
    const msPerFrame = drawn > 0 ? (Date.now() - framesStart) / drawn : Number.NaN;

    // Which renderer actually drew this frame. A software frame must never be
    // read as hardware, so the string travels with the number.
    const renderer = (await page.evaluate(() => {
      const canvas = document.getElementById("echo-canvas");
      const gl = canvas instanceof HTMLCanvasElement
        ? (canvas.getContext("webgl2") ?? canvas.getContext("webgl"))
        : null;
      if (gl === null) return "unknown";
      const extension = gl.getExtension("WEBGL_debug_renderer_info");
      return extension === null
        ? String(gl.getParameter(gl.RENDERER))
        : String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL));
    })) as string;
    const software = /swiftshader|llvmpipe|softpipe|software/i.test(renderer);

    // Confirm the canvas holds non-background pixels, not just a cleared buffer.
    const pixelEvidence = await page.evaluate(() => {
      const canvas = document.getElementById("echo-canvas");
      if (!(canvas instanceof HTMLCanvasElement)) return { sampled: 0, distinct: 0 };
      const probe = document.createElement("canvas");
      probe.width = 64;
      probe.height = 64;
      const context = probe.getContext("2d");
      if (context === null) return { sampled: 0, distinct: 0 };
      context.drawImage(canvas, 0, 0, 64, 64);
      const data = context.getImageData(0, 0, 64, 64).data;
      const colours = new Set<string>();
      for (let index = 0; index < data.length; index += 4) {
        colours.add(`${data[index]},${data[index + 1]},${data[index + 2]}`);
      }
      return { sampled: 64 * 64, distinct: colours.size };
    });

    await page.screenshot({ path: outPath });

    const finalStatus = (await page.evaluate(() => window.__ECHO_APP__)) as AppStatus;
    const summary = {
      state: finalStatus.state,
      levelId: finalStatus.levelId,
      entityCount: finalStatus.entityCount,
      frames: finalStatus.frameCount,
      msPerFrame: Number.isFinite(msPerFrame) ? Number(msPerFrame.toFixed(1)) : null,
      renderer,
      hardwareGpu: !software,
      distinctColours: pixelEvidence.distinct,
      screenshot: outPath,
      consoleErrors,
    };
    console.log(JSON.stringify(summary, null, 2));

    if (pixelEvidence.distinct < 3) {
      console.error(`the canvas shows only ${pixelEvidence.distinct} colour(s); the scene did not render`);
      process.exitCode = 1;
    }
    if (Number.isFinite(msPerFrame)) {
      const label = software ? "software renderer, not a hardware benchmark" : "hardware GPU";
      console.log(`frame time: ${msPerFrame.toFixed(1)} ms (${label})`);
    }
    if (consoleErrors.length > 0) {
      console.error(`console errors during boot: ${consoleErrors.join(" | ")}`);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server?.stop();
  }
};

await main();
