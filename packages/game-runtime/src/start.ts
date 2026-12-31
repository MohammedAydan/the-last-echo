/**
 * DOM wiring shared by the browser dev entry and the Tauri shell. Both call
 * this, so the two builds run identical code against the same markup ids.
 */
import { GameBootError, mountGame, reportBootFailure, type GameHandle } from "./boot.js";
import { createUiRuntime, type UiRuntime } from "./ui-runtime.js";
import { startBasisTranscoder } from "./basis.js";
import { detectSoftwareRenderer } from "./bench/collector.js";
import { compassBearing } from "./compass.js";
import { captureMode } from "./capture-mode.js";
import { speakerLabelAr } from "@echo/ui";

/**
 * The boot signal the installed-build smoke waits for.
 *
 * The title bar is the one channel a check outside this app can read: the
 * webview's console does not reach stdout, and Tauri replaces
 * WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS, so there is no remote debugging port
 * either. `document.title` does not reach that channel - the window title comes
 * from tauri.conf.json and is only changed from Rust - so the state is handed to
 * the host, which puts it in the title bar. In a browser there is no host and the
 * document title is the only channel there is.
 */
type BootState = "ready" | "failed";

interface TauriHost {
  invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
}

const reportBoot = (state: BootState): void => {
  const host = (globalThis as { __TAURI_INTERNALS__?: TauriHost }).__TAURI_INTERNALS__;
  if (host?.invoke !== undefined) {
    // A report, not a requirement: a host that refuses the title must not take
    // the game down with it.
    void host.invoke("boot_signal", { state }).catch(() => undefined);
    return;
  }
  if (typeof document !== "undefined" && !document.title.includes(`- ${state}`)) {
    document.title = `${document.title} - ${state}`;
  }
};


const startHud = (levelId: string, entityCount: number, frameCounter: () => number, software: string | null): void => {
  const hud = document.getElementById("echo-hud");
  if (hud === null) return;
  hud.hidden = false;
  // A frame rate read off a software renderer is not the game's frame rate. The
  // number is still the honest thing to show for the machine that is running it,
  // but a reader who does not know the difference will take 1.7 fps for a defect.
  const renderer = software === null ? "" : " · software renderer";
  let lastFrames = frameCounter();
  let lastSample = performance.now();
  window.setInterval(() => {
    const now = performance.now();
    const frames = frameCounter();
    const fps = ((frames - lastFrames) * 1000) / (now - lastSample);
    lastFrames = frames;
    lastSample = now;
    hud.textContent = `${levelId} · ${entityCount} entities · ${fps.toFixed(1)} fps${renderer}`;
  }, 500);
};

/** The renderer behind the canvas, named only when it is a software one. */
const softwareRenderer = (canvas: HTMLCanvasElement): string | null => {
  const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
  if (gl === null) return null;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  if (info === null) return null;
  return detectSoftwareRenderer(String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)));
};

/** The commit the build was made from, when the build stamped one. */
const buildLabel = (): string => {
  const meta = document.querySelector('meta[name="echo-build"]')?.getAttribute("content");
  return meta ?? "dev";
};

/**
 * The host's own capture-start flag, read live.
 *
 * `--capture-start` is announced by the desktop shell, which cannot run before
 * the page has loaded, so the value is read wherever it is needed rather than
 * once at boot.
 */
const hostStartRequested = (): boolean =>
  (window as unknown as { __ECHO_CAPTURE_START__?: boolean }).__ECHO_CAPTURE_START__ === true;

const startHudFeed = (ui: UiRuntime, game: GameHandle, debugLine: boolean): number =>
  window.setInterval(() => {
    const snapshot = game.recorder?.snapshot();
    const status = game.status;
    if (debugLine) {
      ui.hud.setStatus(`${status.levelId ?? "—"} · ${status.frameCount} f · ${snapshot?.recorder.state ?? "idle"}`);
    }
    // The readings the player gets. The bearing is the camera's own heading
    // mapped to a compass: yaw 0 looks down -Z, which is north, so the bearing
    // is the negative of the yaw in degrees.
    // The camera's own heading, not the controller's: a capture poses the
    // camera directly, so a bearing read from the movement code would report
    // north in every frame the player never walked to.
    const camera = game.app.root.findByName("player-camera");
    // From the camera's forward vector, not from a yaw number: the sign of a
    // yaw depends on which axis a convention calls zero, and a bearing that is
    // 180 degrees out is worse than no bearing at all. The world's convention is
    // +Z north and +X east, so the bearing is atan2(x, z) - the same one the
    // skyline builds the pyramids on.
    const forward = camera?.forward;
    // No camera means no heading. It does not mean north: a missing value that
    // renders as a confident 000 would be believed.
    const bearing = forward === undefined ? null : compassBearing(forward);
    // Landmarks for the bearing strip: the recorder case is the camp and the pit
    // ladder is the dig. Both are level entities, so the mark points at something
    // that exists rather than at a coordinate someone typed. The labels belong to
    // the UI's string table, so only the kind travels.
    const marks: { id: "camp" | "dig"; bearing: number }[] = [];
    const eye = camera?.getPosition();
    if (game !== null && eye !== undefined) {
      for (const entity of game.level.entities) {
        const kind = entity.id === "recorder_case_01" ? "camp" : entity.id === "ladder_pit" ? "dig" : null;
        if (kind === null) continue;
        const dx = entity.position[0] - eye.x;
        const dz = entity.position[2] - eye.z;
        // The world's convention, the same one the compass and the skyline use:
        // +Z is north, +X is east, bearing = atan2(x, z).
        marks.push({ id: kind, bearing: ((Math.atan2(dx, dz) * 180) / Math.PI + 360) % 360 });
      }
    }
    // Reach, not sight: the reticle is a promise that pressing the key does
    // something, so it lights up on the same distance the interaction uses.
    const nearest = game === null || eye === undefined
      ? Number.POSITIVE_INFINITY
      : game.level.entities.reduce((best, entity) => {
          if (!entity.interactive) return best;
          return Math.min(best, Math.hypot(entity.position[0] - eye.x, entity.position[2] - eye.z));
        }, Number.POSITIVE_INFINITY);
    const prompt = game.interaction?.prompt();
    ui.setHud({
      recorder: snapshot?.recorder.state ?? null,
      bearingDegrees: bearing,
      clipsHeld: snapshot?.clipsHeld ?? null,
      clipsCapacity: snapshot?.clipsCapacity ?? null,
      echoMs: snapshot?.echoMs ?? null,
      nearby: nearest <= 3,
      targeting: prompt !== null && prompt !== undefined,
      marks,
    });
    if (prompt === null || prompt === undefined) ui.hud.prompt.hide();
    else {
      ui.hud.prompt.show("E", prompt.ar);
      ui.hud.subtitles.hide();
    }
    void speakerLabelAr;
    // The host's start flag can only be set from outside the page, and the host
    // is not able to run before the webview has loaded. The feed is already
    // running every 250 ms, so the flag is read here on every tick rather than
    // once at boot: a capture that sets it a second late still starts, instead
    // of being a race it loses silently.
    if (hostStartRequested() && ui.state().screen === "title") ui.setScreen("playing");
  }, 250);

export const startRuntime = (): void => {
  const canvas = document.getElementById("echo-canvas");
  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new Error('the host document must contain <canvas id="echo-canvas">');
  }

  const params = new URLSearchParams(window.location.search);
  const requestedLevel = params.get("level");
  // The HUD is off unless it is asked for. It used to be the other way round -
  // `?capture` turned it off for screenshots - which put a frame counter and an
  // entity count on a player's screen in the shipped build. `?hud` turns it on.
  const hudRequested = params.has("hud");
  // Capture mode is for screenshots: the interface is driven explicitly through
  // `?ui=<screen>` so a frame of a screen is the screen itself.
  // `--capture-start` on the installed app sets this global from the host; the
  // query string carries the same intent for the dev server. Only the pair of
  // them, never a query string on its own, can skip the title.
  const hostSaysStart = hostStartRequested();
  const { capture: captureActive, start: startRequested } = captureMode(params, hostSaysStart);
  const requestedScreen = params.get("ui");

  let feed = 0;
  let game: GameHandle | null = null;
  const ui = createUiRuntime({
    build: buildLabel(),
    onStart: () => {
      ui.setScreen("playing");
      void canvas.requestPointerLock?.();
    },
    onResume: () => {
      void canvas.requestPointerLock?.();
    },
    onPauseChange: (paused) => {
      document.body.dataset["echoPaused"] = paused ? "true" : "false";
    },
    onSettingsChange: (settings) => {
      // The settings are the game's, not the stylesheet's: every control that
      // exists is applied to the system it names, here and at boot.
      applySettingsToGame(settings);
    },
    onSelectClip: (index) => {
      game?.recorder?.selectClip(index);
    },
  });
  // Before the first asset loads, not after: a KTX2 that arrives before the
  // transcoder has a worker is queued forever, because the engine hands the job
  // to a client that does not exist yet and never re-checks. It is also silent -
  // see basis.ts - so a level that uses KTX2 would sit at "loading" with nothing
  // in the console.
  startBasisTranscoder();

  /**
   * Applies the player's settings to the systems they describe.
   *
   * Called on every change and once when the game is ready, because the runtime
   * does not exist yet while the title screen is up and a player can change the
   * volume before pressing Begin.
   */
  // A function declaration, not a const arrow: the UI runtime calls
  // onSettingsChange while it is being constructed, which is before a const
  // assigned below it would exist.
  function applySettingsToGame(settings: {
    readonly master: number;
    readonly music: number;
    readonly sensitivity: number;
    readonly invertY: boolean;
    readonly subtitleSize: number;
  }): void {
    document.documentElement.style.setProperty("--e-subtitle-scale", String(settings.subtitleSize));
    if (game === null) return;
    game.audio.setMix({ master: settings.master, music: settings.music });
    game.player?.controller.applySettings({
      mouseSensitivity: settings.sensitivity,
      invertY: settings.invertY,
    });
  }


  mountGame({ canvas, ...(requestedLevel === null ? {} : { levelFile: requestedLevel }) })
    .then((handle) => {
      game = handle;
      // The level is built and the render loop is running: this is the moment the
      // outside check has been waiting for, and it is a fact the app knows and a
      // clock does not.
      reportBoot("ready");
      if (hudRequested) startHud(handle.status.levelId ?? "unknown", handle.status.entityCount, () => handle.status.frameCount, softwareRenderer(canvas));
      // A capture starts in the game unless it names a screen; an ordinary
      // launch starts on the title, which is what the title smoke tests.
      ui.setScreen(
        startRequested
          ? "playing"
          : captureActive
            ? (requestedScreen === null ? "playing" : (requestedScreen as never))
            : "title",
      );
      // The feed runs in capture mode too: a capture of the HUD must be the
      // HUD the player gets, prompt and all, not a HUD with its prompt missing.
      // The status line is a development instrument: it is on only when the
      // page asks for it, and off in every frame anyone is shown.
      feed = startHudFeed(ui, handle, params.has("debug"));
      applySettingsToGame(ui.settings());
      // Whether there is anything to continue, asked of the save runtime rather
      // than assumed: this was hard-coded false and the control never appeared.
      void handle.save
        .list()
        .then((slots) => ui.setHasSave(slots.length > 0))
        .catch(() => ui.setHasSave(false));
      reportBoot("ready");
      if (handle.status.warnings.length > 0) console.warn("level warnings", handle.status.warnings);
    })
    .catch((error: unknown) => {
      reportBootFailure(error);
      reportBoot("failed");
      if (error instanceof GameBootError) {
        // A boot error does not always carry contract issues: a failed asset
        // fetch is a hard error with none, and an empty list under "did not
        // pass validation" told the player nothing. The message is the report
        // when there is nothing else to list.
        const details = error.issues.length > 0
          ? error.issues.map((problem) => `${problem.path}: ${problem.message}`)
          : [error.message];
        ui.showError(error.issues.length > 0 ? "validation" : "runtime", details);
        return;
      }
      ui.showError("runtime", [String(error)]);
      console.error(error);
    });

  window.addEventListener("beforeunload", () => {
    if (feed !== 0) window.clearInterval(feed);
    ui.dispose();
  });
};
