/**
 * DOM wiring shared by the browser dev entry and the Tauri shell. Both call
 * this, so the two builds run identical code against the same markup ids.
 */
import { GameBootError, mountGame, type GameHandle } from "./boot.js";
import { createUiRuntime, type UiRuntime } from "./ui-runtime.js";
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
    const bearing =
      forward === undefined ? null : ((Math.atan2(forward.x, -forward.z) * 180) / Math.PI + 360) % 360;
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
