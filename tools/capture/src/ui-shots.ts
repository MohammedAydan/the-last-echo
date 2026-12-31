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
import { VIEWPOINTS } from "./viewpoints.js";

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};

const level = argument("level", "test/TEST_COURSE.level.json");
const width = Number(argument("width", "1600"));
const height = Number(argument("height", "900"));
const screens = argument("screens", "title,menu,paused,settings,playing").split(",");
const prefix = argument("prefix", "ui");
const locale = argument("locale", "ar");
/** Camera pose for a HUD frame: from, then look at, as "x,y,z". */
const from = argument("from", "");
const look = argument("look", "");
/**
 * A named viewpoint from the capture tool's own set, which is the pose a frame
 * should carry whenever it shows the game behind the interface. The eye is
 * derived from the runtime's ground at pose time, so a UI frame and a viewpoint
 * frame taken at the same name are the same camera and can be compared.
 */
const viewpointName = argument("viewpoint", "");
/**
 * The recorder panel is the player's instrument, not part of the resting HUD:
 * it is opened with a key. A HUD frame shows the game with it closed, and a
 * frame of the panel itself asks for it with --panel 1.
 */
const showPanel = argument("panel", "0") === "1";

/**
 * How long one screenshot may take.
 *
 * This is a deadline on a software rasteriser, not on a person's patience. A
 * 1600x900 frame of this level measures about 12.5 s under SwiftShader, and a CI
 * runner shooting while other render jobs share the box can double that; a 20 s
 * budget left under eight seconds of headroom and the job failed on a frame the
 * page had already drawn. Two minutes is not generous for a frame that costs
 * 12.5 s, it is the first number with room for the box being busy.
 */
const SCREENSHOT_TIMEOUT_MS = Number(argument("shot-timeout", "120000"));
const viewpoint = VIEWPOINTS.find((entry) => entry.name === viewpointName);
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
  viewpoint: string | null;
  /** Where the camera was, and what the runtime's ground function said was under it. */
  camera: [number, number, number] | null;
  ground: number | null;
  eye: [number, number, number] | null;
  surface: number | null;
  viewport: { width: number; height: number };
  capturedAt: string;
};

const frames: FrameRecord[] = [];
/** The eye actually used, and the ground it was derived from. */
let posedEye: [number, number, number] | null = null;
let posedSurface: number | null = null;

const describe = async (
  page: { evaluate: (fn: () => Record<string, unknown>) => Promise<Record<string, unknown>> },
): Promise<{ build: string; paused: boolean; ground: number | null; camera: [number, number, number] | null }> => {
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
    // Where the camera is and what the runtime says is under it. A frame with a
    // camera height and no world beside it invites the question "is that height
    // right?" - and two lanes spent a round trip on exactly that, on two levels
    // whose ground differs by 1.6 m at the same plan position.
    let ground: number | null = null;
    let camera: [number, number, number] | null = null;
    try {
      const player = (window as unknown as Record<string, any>)["__ECHO_PLAYER__"];
      const entity = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"]?.root?.findByName("player-camera");
      if (entity !== undefined && entity !== null) {
        const position = entity.getPosition();
        camera = [position.x, position.y, position.z];
        if (player?.groundAt !== undefined) ground = player.groundAt(position.x, position.z);
      }
    } catch {
      /* a failed boot has no camera; the fields stay null rather than lying */
    }
    return { build: stamped, paused, ground, camera };
  });
  // The page stamps a build marker, but the authoritative commit is the one CI
  // ran from: prefer it so a frame can never claim the wrong revision.
  const fromCi = process.env["GITHUB_SHA"]?.slice(0, 7) ?? "";
  const build = fromCi !== "" ? fromCi : String(facts["build"]);
  return {
    build,
    paused: facts["paused"] === true,
    ground: typeof facts["ground"] === "number" ? facts["ground"] : null,
    camera: Array.isArray(facts["camera"]) ? (facts["camera"] as [number, number, number]) : null,
  };
};

const record = (
  file: string,
  screen: string,
  facts: { build: string; paused: boolean; ground: number | null; camera: [number, number, number] | null },
): void => {
  frames.push({
    file,
    screen,
    locale,
    level,
    build: facts.build,
    paused: facts.paused,
    drivenVia: "ui-state-machine",
    pose: from !== "" && look !== "" ? { from, look } : null,
    viewpoint: viewpointName !== "" ? viewpointName : null,
    camera: facts.camera,
    ground: facts.ground,
    eye: posedEye,
    surface: posedSurface,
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

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page, consoleErrors } = await launch({ width, height });
  try {
    if (loadingOnly) {
      await page.goto(`${DEFAULT_URL}?capture=1&level=${level}`, { waitUntil: "domcontentloaded" });
      // The loading screen is only up until the game mounts, so a fixed delay is
      // a race: on a fast runner the boot finished first and the frame was the
      // playing screen with the HUD in the corner, which read as a loading screen
      // with no indicator. The screen is set explicitly instead, so the frame is
      // the loading screen on every machine.
      await page.waitForFunction(
        () => (window as unknown as Record<string, any>)["__ECHO_UI__"] !== undefined,
        undefined,
        { timeout: 60_000 },
      );
      await page.evaluate(() => (window as unknown as Record<string, any>)["__ECHO_UI__"].setScreen("loading"));
      await page.waitForTimeout(loadingDelayMs);
      const path = resolve(REPORTS_DIR, `${prefix}-loading.png`);
      await page.screenshot({ path, timeout: SCREENSHOT_TIMEOUT_MS });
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
    // A pose needs the player runtime, and only a pose does: a failed boot has
    // no player and its error screen still has to be photographable.
    if (viewpointName !== "" || (from !== "" && look !== "")) {
      await page.waitForFunction(
        () => (window as unknown as Record<string, unknown>)["__ECHO_PLAYER__"] !== undefined,
        undefined,
        { timeout: 30_000 },
      );
    }
    if (viewpointName !== "") {
      if (viewpoint === undefined) {
        throw new Error(`no viewpoint named ${viewpointName}; the set has ${VIEWPOINTS.length}`);
      }
      const pose = await page.evaluate(
        (v: { at: readonly [number, number]; above: number; look: readonly [number, number, number]; pitch: number | null }) => {
          const player = (window as unknown as Record<string, any>)["__ECHO_PLAYER__"];
          const surface: number = player.groundAt(v.at[0], v.at[1]);
          const eye: [number, number, number] = [v.at[0], surface + v.above, v.at[1]];
          const yaw = (Math.atan2(-(v.look[0] - eye[0]), -(v.look[2] - eye[2])) * 180) / Math.PI;
          const pitch =
            v.pitch ??
            (Math.atan2(v.look[1] - eye[1], Math.hypot(v.look[0] - eye[0], v.look[2] - eye[2])) * 180) / Math.PI;
          player.setEye(eye, yaw, pitch);
          return { eye, surface };
        },
        { at: viewpoint.at, above: viewpoint.eyeAbove, look: viewpoint.lookAt, pitch: viewpoint.pitch ?? null },
      );
      posedEye = pose.eye;
      posedSurface = pose.surface;
      console.log(`viewpoint ${viewpointName}: eye ${JSON.stringify(pose.eye)} (surface ${pose.surface})`);
      await page.waitForTimeout(600);
    } else if (from !== "" && look !== "") {
      const parse = (value: string): [number, number, number] => {
        const parts = value.split(",").map(Number);
        return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
      };
      const eye = parse(from);
      const target = parse(look);
      // The two angles are arithmetic, so they are computed here rather than
      // inside the page: the page gets one call with numbers it cannot mistype.
      const yaw = (Math.atan2(-(target[0] - eye[0]), -(target[2] - eye[2])) * 180) / Math.PI;
      const pitch = (Math.atan2(target[1] - eye[1], Math.hypot(target[0] - eye[0], target[2] - eye[2])) * 180) / Math.PI;
      await page.evaluate(([a, b, c, yawDegrees, pitchDegrees]) => {
        const player = (window as unknown as Record<string, any>)["__ECHO_PLAYER__"];
        player.setEye([a, b, c], yawDegrees, pitchDegrees);
      }, [eye[0], eye[1], eye[2], yaw, pitch]);
      posedEye = eye;
      await page.waitForTimeout(600);
    }

    // The recorder panel is an instrument the player opens, not a permanent
    // third of the screen. On main it was a div appended to the body at boot
    // with no hidden attribute and no toggle, so the first second of the game
    // was a puzzle panel over the world. A capture that cannot tell the
    // difference between the game and its instrument is not evidence, so the
    // boot state is checked before any screen is set.
    const bootPanel = (await page.evaluate(() => {
      const panel = document.querySelector("#echo-recorder") as HTMLElement | null;
      if (panel === null) return null;
      const rect = panel.getBoundingClientRect();
      return {
        open: !panel.hidden && getComputedStyle(panel).display !== "none",
        share: (rect.width * rect.height) / (window.innerWidth * window.innerHeight),
      };
    })) as { open: boolean; share: number } | null;
    if (bootPanel !== null && bootPanel.open) {
      throw new Error(
        `the recorder panel is open at boot, covering ${(bootPanel.share * 100).toFixed(1)}% of the frame`,
      );
    }

    for (const screen of screens) {
      await page.evaluate(([name, nextLocale]) => {
        const handle = (window as unknown as Record<string, any>)["__ECHO_UI__"];
        handle?.setLocale(nextLocale);
        handle?.setScreen(name);
      }, [screen, locale]);
      await page.waitForTimeout(600);
      // Coming back from a paused screen the first frames are the paused world:
      // a sequence of paused, settings, playing produced a black playing frame.
      // Three rendered frames is the smallest wait that is about the renderer
      // rather than about the clock.
      if (screen === "playing") {
        await page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              const view = window as unknown as { requestAnimationFrame: (cb: () => void) => void };
              view.requestAnimationFrame(() => view.requestAnimationFrame(() => view.requestAnimationFrame(() => resolve())));
            }),
        );
        await page.waitForTimeout(400);
      }
      // A screen that is dismissed has to take its layers with it. A scrim left
      // in the DOM dims everything after it, and the frame still looks plausible
      // - this is the assertion that turns that into a failure.
      // The dim behind a screen is owned by the renderer: one layer on every
      // screen that is not the game, none on the game itself. The count is read
      // beside the screen the interface actually reached, not the name that was
      // asked for, so a screen name the state machine does not know fails here
      // instead of being photographed under a name it never had.
      const dim = (await page.evaluate(() => ({
        screen: (window as unknown as Record<string, any>)["__ECHO_UI__"]?.state?.().screen ?? null,
        layers: document.querySelectorAll(".e-scrim").length,
      }))) as { screen: string | null; layers: number };
      if (dim.screen !== screen) {
        throw new Error(`asked for the ${screen} screen and the interface is on ${String(dim.screen)}`);
      }
      const expectedScrims = screen === "playing" ? 0 : 1;
      if (dim.layers !== expectedScrims) {
        throw new Error(
          `${String(dim.layers)} scrim layer(s) in the DOM on the ${screen} screen, expected ${String(expectedScrims)}`,
        );
      }
      await page.evaluate((panelVisible: boolean) => {
        // The panel is #echo-recorder: the ported component kept the legacy id
        // so the deaf-playthrough check can still drive it.
        // The panel is closed by default now and opens on its key, so a capture
        // of it has to open it the way the player does rather than force a
        // display rule against a hidden attribute.
        for (const panel of Array.from(document.querySelectorAll("#echo-recorder, .recorder-panel"))) {
          if (panelVisible) (panel as HTMLElement).removeAttribute("hidden");
          else panel.setAttribute("hidden", "true");
        }
      }, showPanel);
      await page.waitForTimeout(120);
      const path = resolve(REPORTS_DIR, `${prefix}-${screen}.png`);
      await page.screenshot({ path, timeout: SCREENSHOT_TIMEOUT_MS });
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
