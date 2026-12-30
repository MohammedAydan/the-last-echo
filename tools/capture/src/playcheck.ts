/**
 * Playability pass: what a person can actually do in the running game.
 *
 * Not a unit test and not a review. It boots the real build in a browser, drives
 * it the way a player would, and answers one question per check with a yes or a
 * no and the numbers behind it. The report is the JSON it prints.
 *
 * Two things this harness learned the hard way, and both are why it is written
 * the way it is:
 *
 * 1. Every hold is generous. Under the software renderer the frame rate is
 *    under one frame per second and it moves between runs on the same box, so a
 *    control held for one second may not see a single frame: crouch looked
 *    broken until it was held for four. A short hold here measures the
 *    renderer, not the game. Do not quote a software figure as a constant - it
 *    is a range, and it is not a hardware frame rate.
 * 2. Walking is checked through both paths, the keyboard and the capture input
 *    API. If one moves the player and the other does not, the fault is in the
 *    binding; if neither does, it is in the controller. They are reported
 *    separately because they fail for different reasons.
 *
 * The frame rate is reported as the renderer it ran on. A software figure is
 * never a hardware frame rate, and nothing here should be quoted as one.
 *
 * Run: pnpm tsx tools/capture/src/playcheck.ts [-- --level giza] [-- --url ...]
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { launch } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL, REPORTS_DIR } from "./paths.js";

const argument = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? (process.argv[index + 1] as string) : fallback;
};

/** `test` is the small course; `giza` is the shipped level and needs the memory. */
const LEVELS: Record<string, string> = {
  test: "test/TEST_COURSE.level.json",
  giza: "giza/GIZA_FIELD_BASE.level.json",
};
const levelKey = argument("level", "test");
const level = LEVELS[levelKey] ?? levelKey;
const url = argument("url", DEFAULT_URL);
const screenshot = resolve(REPORTS_DIR, `playcheck-${levelKey}.png`);

const main = async (): Promise<void> => {
  mkdirSync(REPORTS_DIR, { recursive: true });
  const server = url === DEFAULT_URL ? await startPreviewServer(url) : null;
  const { browser, page, consoleErrors } = await launch({ width: 1280, height: 720 });
  const report: Record<string, unknown> = { level: levelKey, consoleErrors };
  let failed = false;

  try {
    const startedAt = Date.now();
    await page.goto(`${url}?capture=1&level=${level}`, { waitUntil: "domcontentloaded" });
    let state = "unknown";
    while (Date.now() - startedAt < 240_000) {
      state = await page.evaluate(() => window.__ECHO_APP__?.state ?? "missing").catch(() => "crashed");
      if (state !== "booting" && state !== "unknown" && state !== "missing") break;
      await page.waitForTimeout(400);
    }
    report.boot = {
      state,
      seconds: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
      levelId: await page.evaluate(() => window.__ECHO_APP__?.levelId ?? null).catch(() => null),
      entities: await page.evaluate(() => window.__ECHO_APP__?.entityCount ?? null).catch(() => null),
    };
    if (state !== "ready") {
      // A crash here is the renderer running out of memory, not a broken level:
      // Giza's textures do not fit beside the build on a small box. Say which,
      // so the next person does not read it as a game defect.
      report.verdict = state === "crashed"
        ? "the renderer process died during boot; on a small box this is the level's texture set outgrowing the machine, not a level defect"
        : `did not reach ready (state: ${state})`;
      // The exit code is set here as well as through `failed`, because this
      // path returns from inside the try and that skips the `if (failed)` below
      // the finally. A boot that never reached ready is the one fault this pass
      // exists to report, and a check that prints the verdict and exits 0 is a
      // check that cannot fail - the run would go green on a level that never
      // loaded.
      failed = true;
      process.exitCode = 1;
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    await page.waitForFunction(() => window.__ECHO_PLAYER__ !== undefined, undefined, { timeout: 20_000 });

    report.renderer = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl");
      const info = gl?.getExtension("WEBGL_debug_renderer_info");
      return info === null || info === undefined ? "unknown" : String(gl?.getParameter(info.UNMASKED_RENDERER_WEBGL));
    });

    const frameCount = async (): Promise<number> => page.evaluate(() => window.__ECHO_APP__?.frameCount ?? 0);
    const before = await frameCount();
    await page.waitForTimeout(5000);
    const frames = Number((((await frameCount()) - before) / 5).toFixed(2));
    report.frameRate = { fps: frames, note: frames < 5 ? "software rasteriser; this is not a hardware frame rate" : "plausibly hardware" };

    const spawn = await page.evaluate(() => {
      const player = window.__ECHO_PLAYER__!;
      const snapshot = player.snapshot();
      const ground = player.groundAt?.(snapshot.position[0], snapshot.position[2]) ?? null;
      return {
        position: snapshot.position.map((value: number) => Number(value.toFixed(2))),
        eye: Number(snapshot.eye[1].toFixed(2)),
        ground: ground === null ? null : Number(ground.toFixed(2)),
        footAboveGround: ground === null ? null : Number((snapshot.position[1] - ground).toFixed(3)),
        eyeAboveFoot: Number((snapshot.eye[1] - snapshot.position[1]).toFixed(2)),
        onGround: snapshot.onGround,
      };
    });
    report.spawn = spawn;
    // A spawn is on the ground or it is not; a tolerance is a way of not saying.
    // And a missing `groundAt` must not read as a pass: the optional call above
    // leaves `footAboveGround` null when the method is absent, and a bare
    // `!== null` test would then skip the assertion and report a clean spawn it
    // never measured.
    if (spawn.ground === null) {
      report.spawnVerdict = "the player exposes no groundAt(), so the spawn height was not measured";
      failed = true;
    } else if (Math.abs(spawn.footAboveGround ?? 0) > 0.05) {
      failed = true;
    }

    const walk = async (mode: "keyboard" | "input"): Promise<unknown> => {
      const start = await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot());
      if (mode === "keyboard") {
        await page.click("canvas", { position: { x: 640, y: 360 } }).catch(() => undefined);
        await page.keyboard.down("KeyW");
      } else {
        await page.evaluate(() => window.__ECHO_PLAYER__!.setInput({ forward: 1 }));
      }
      await page.waitForTimeout(6000);
      // Read while the input is still held: releasing it first decays the
      // reported speed to zero, and then the report blames the controller for
      // something the harness did.
      const end = await page.evaluate(() => window.__ECHO_PLAYER__!.snapshot());
      if (mode === "keyboard") await page.keyboard.up("KeyW");
      else await page.evaluate(() => window.__ECHO_PLAYER__!.setInput(null));
      await page.waitForTimeout(300);
      const travelled = Math.hypot(end.position[0] - start.position[0], end.position[2] - start.position[2]);
      return {
        travelledMetres: Number(travelled.toFixed(2)),
        controllerReportsSpeed: Number(end.speed.toFixed(2)),
        onGround: end.onGround,
      };
    };
    report.walkKeyboard = await walk("keyboard");
    report.walkInput = await walk("input");
    // Movement below a metre in six seconds is the frame rate, not the control:
    // the controller's own speed says whether it thinks it is walking.
    const walked = report.walkInput as { travelledMetres: number; controllerReportsSpeed: number };
    report.walkVerdict = walked.controllerReportsSpeed > 1
      ? `the controller walks at ${walked.controllerReportsSpeed} m/s but the frame rate only advanced ${walked.travelledMetres} m in 6 s, so the controls work and the renderer is the limit`
      : "the controller does not think it is moving, which is a control fault rather than a frame rate one";
    if (walked.controllerReportsSpeed <= 1) failed = true;

    const crouch = await page.evaluate(async () => {
      const player = window.__ECHO_PLAYER__!;
      const before = player.snapshot();
      player.setInput({ crouch: true });
      await new Promise((done) => setTimeout(done, 4000));
      const held = player.snapshot();
      player.setInput(null);
      await new Promise((done) => setTimeout(done, 2000));
      const released = player.snapshot();
      return {
        eyeBefore: Number(before.eye[1].toFixed(2)),
        eyeHeld: Number(held.eye[1].toFixed(2)),
        stanceHeld: held.stance,
        stanceReleased: released.stance,
      };
    });
    report.crouch = crouch;
    if (crouch.stanceHeld !== "crouch" || crouch.eyeHeld >= crouch.eyeBefore) failed = true;

    const interaction = await page.evaluate(async () => {
      const player = window.__ECHO_PLAYER__!;
      player.setView([0, 0, -2.6], 0, -8);
      await new Promise((done) => setTimeout(done, 2000));
      const prompt = window.__ECHO_INTERACTION__?.prompt() ?? null;
      const before = window.__ECHO_INTERACTION__?.state()["evidence_mahmoud"] ?? null;
      let used: unknown = null;
      for (let attempt = 0; attempt < 5 && used === null; attempt += 1) {
        used = (await window.__ECHO_INTERACTION__?.interact()) ?? null;
        await new Promise((done) => setTimeout(done, 800));
      }
      const after = window.__ECHO_INTERACTION__?.state()["evidence_mahmoud"] ?? null;
      return { promptShown: prompt?.interactionId ?? null, promptEnglish: prompt?.en ?? null, before, after, interacted: used !== null };
    });
    report.interaction = interaction;
    if (interaction.promptShown === null || interaction.interacted === false) failed = true;

    report.ui = await page.evaluate(() => {
      const ids = ["echo-hud", "echo-prompt", "echo-crosshair", "echo-compass"];
      const result: Record<string, unknown> = {};
      for (const id of ids) {
        const element = document.getElementById(id);
        if (element === null) {
          result[id] = "absent";
          continue;
        }
        const style = window.getComputedStyle(element);
        const box = element.getBoundingClientRect();
        result[id] = {
          display: style.display,
          width: Math.round(box.width),
          height: Math.round(box.height),
          text: (element.textContent ?? "").trim().slice(0, 60),
        };
      }
      return result;
    });

    await page.screenshot({ path: screenshot });
    report.screenshot = screenshot;
    report.consoleErrors = consoleErrors;
    if (consoleErrors.length > 0) failed = true;
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
    server?.stop();
  }
  if (failed) process.exitCode = 1;
};

await main();
