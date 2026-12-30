/**
 * DOM wiring shared by the browser dev entry and the Tauri shell. Both call
 * this, so the two builds run identical code against the same markup ids.
 */
import { GameBootError, mountGame, type GameHandle } from "./boot.js";
import { createUiRuntime, type UiRuntime } from "./ui-runtime.js";
import { compassBearing } from "./compass.js";
import { speakerLabelAr } from "@echo/ui";


/** The commit the build was made from, when the build stamped one. */
const buildLabel = (): string => {
  const meta = document.querySelector('meta[name="echo-build"]')?.getAttribute("content");
  return meta ?? "dev";
};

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
    // 180 degrees out is worse than no bearing at all. atan2(x, -z) is zero when
    // the camera looks down -Z, which is north, and 90 when it looks down +X.
    const forward = camera?.forward;
    // No camera means no heading. It does not mean north: a missing value that
    // renders as a confident 000 would be believed.
    const bearing = forward === undefined ? null : compassBearing(forward);
    ui.setHud({
      recorder: snapshot?.recorder.state ?? null,
      bearingDegrees: bearing,
      clipsHeld: snapshot?.clipsHeld ?? null,
      clipsCapacity: snapshot?.clipsCapacity ?? null,
      echoMs: snapshot?.echoMs ?? null,
    });
    const prompt = game.interaction?.prompt();
    if (prompt === null || prompt === undefined) ui.hud.prompt.hide();
    else {
      ui.hud.prompt.show("E", prompt.ar);
      ui.hud.subtitles.hide();
    }
    void speakerLabelAr;
  }, 250);

/**
 * `?debug=1`: one on-screen panel that answers "what is this frame running on"
 * without a console. The user is the only person who can run this build on the
 * machine that reports the problem, so the numbers have to be readable at a
 * glance and reachable from a link.
 *
 * It reads the renderer string the boot already captured, the canvas's backing
 * store, the device pixel ratio, the draw call count and a rolling median frame
 * time over the last 60 frames. Published on `__ECHO_FLAGS__` as well, so a
 * capture can prove which build and which renderer drew the frame it shows.
 */
interface DebugSource {
  readonly glRenderer: string | null;
  readonly drawCalls: () => number;
  readonly frameCount: () => number;
}

interface DebugPanel {
  readonly setVisible: (visible: boolean) => void;
  readonly toggle: () => void;
}

const startDebugPanel = (canvas: HTMLCanvasElement, source: DebugSource): DebugPanel => {
  const panel = document.createElement("div");
  panel.id = "echo-debug";
  panel.style.cssText = [
    "position:fixed", "left:8px", "top:8px", "z-index:2147483647",
    "font:14px/1.5 ui-monospace,Menlo,Consolas,monospace", "color:#fff",
    "background:rgba(0,0,0,0.75)", "padding:10px 12px", "white-space:pre",
    "direction:ltr", "text-align:left", "pointer-events:none", "border-radius:4px",
  ].join(";");
  document.body.append(panel);
  // Hidden until asked for. A query parameter is not a way to reach this in the
  // desktop app: the Tauri window declares no url, so it loads a local origin and
  // `window.location.search` is empty. A key is the only thing that works there,
  // and an overlay that is on by default is a panel shipped to every player.
  let visible = false;
  panel.style.display = "none";

  const frameMs: number[] = [];
  let lastFrames = source.frameCount();
  let lastAt = performance.now();
  window.setInterval(() => {
    const now = performance.now();
    const frames = source.frameCount();
    const drawn = frames - lastFrames;
    if (drawn > 0) {
      frameMs.push((now - lastAt) / drawn);
      if (frameMs.length > 60) frameMs.shift();
    }
    lastFrames = frames;
    lastAt = now;
    const sorted = [...frameMs].sort((a, b) => a - b);
    const median = sorted.length === 0 ? Number.NaN : (sorted[Math.floor(sorted.length / 2)] as number);
    const flags = {
      build: "production",
      renderer: source.glRenderer ?? "unavailable",
      canvas: `${canvas.width}x${canvas.height}`,
      css: `${canvas.clientWidth}x${canvas.clientHeight}`,
      dpr: window.devicePixelRatio,
      drawCalls: source.drawCalls(),
      frameMs: Number.isNaN(median) ? null : Math.round(median * 10) / 10,
      fps: Number.isNaN(median) || median === 0 ? null : Math.round((1000 / median) * 10) / 10,
    };
    (globalThis as unknown as { __ECHO_FLAGS__?: typeof flags }).__ECHO_FLAGS__ = flags;
    if (!visible) return;
    panel.textContent = [
      `renderer  ${flags.renderer}`,
      `canvas    ${flags.canvas} css ${flags.css} dpr ${flags.dpr}`,
      `draws     ${flags.drawCalls}`,
      `frame     ${flags.frameMs ?? "?"} ms   ${flags.fps ?? "?"} fps`,
    ].join("\n");
  }, 500);

  return {
    setVisible: (next: boolean) => {
      visible = next;
      panel.style.display = next ? "block" : "none";
    },
    toggle: () => {
      visible = !visible;
      panel.style.display = visible ? "block" : "none";
    },
  };
};

export const startRuntime = (): void => {
  const canvas = document.getElementById("echo-canvas");
  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new Error('the host document must contain <canvas id="echo-canvas">');
  }

  const params = new URLSearchParams(window.location.search);
  const requestedLevel = params.get("level");
  // Capture mode is for screenshots: the interface is driven explicitly through
  // `?ui=<screen>` so a frame of a screen is the screen itself.
  const captureMode = params.has("capture");
  const requestedScreen = params.get("ui");

  let feed = 0;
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

  let game: GameHandle | null = null;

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
      ui.setScreen(captureMode ? (requestedScreen === null ? "playing" : (requestedScreen as never)) : "title");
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
      // `?debug=1` opens it at boot, which is what the harness uses. F3 and the
      // backtick toggle it anywhere else, because the desktop build has no query
      // string to put a parameter in and the person who reports "still slow" is
      // running that build.
      const debugPanel = startDebugPanel(canvas, {
        glRenderer: handle.status.glRenderer,
        drawCalls: () => handle.app.stats.drawCallCount,
        frameCount: () => handle.status.frameCount,
      });
      if (params.has("debug")) debugPanel.setVisible(true);
      window.addEventListener("keydown", (event) => {
        if (event.key !== "F3" && event.key !== "`") return;
        event.preventDefault();
        debugPanel.toggle();
      });

      if (handle.status.warnings.length > 0) console.warn("level warnings", handle.status.warnings);
    })
    .catch((error: unknown) => {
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
