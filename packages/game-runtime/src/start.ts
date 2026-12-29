/**
 * DOM wiring shared by the browser dev entry and the Tauri shell. Both call
 * this, so the two builds run identical code against the same markup ids.
 */
import { GameBootError, mountGame, type GameHandle } from "./boot.js";
import { createUiRuntime, type UiRuntime } from "./ui-runtime.js";
import { speakerLabelAr } from "@echo/ui";

const showError = (title: string, lines: readonly string[]): void => {
  const panel = document.getElementById("echo-error");
  if (panel === null) return;
  panel.hidden = false;
  panel.innerHTML = "";
  const heading = document.createElement("h1");
  heading.textContent = title;
  panel.append(heading);
  const list = document.createElement("ul");
  for (const line of lines) {
    const item = document.createElement("li");
    item.textContent = line;
    list.append(item);
  }
  panel.append(list);
};

/** The commit the build was made from, when the build stamped one. */
const buildLabel = (): string => {
  const meta = document.querySelector('meta[name="echo-build"]')?.getAttribute("content");
  return meta ?? "dev";
};

const startHudFeed = (ui: UiRuntime, game: GameHandle): number =>
  window.setInterval(() => {
    const snapshot = game.recorder?.snapshot();
    const status = game.status;
    ui.hud.setStatus(`${status.levelId ?? "—"} · ${status.frameCount} f · ${snapshot?.recorder.state ?? "idle"}`);
    const prompt = game.interaction?.prompt();
    if (prompt === null || prompt === undefined) ui.hud.prompt.hide();
    else {
      ui.hud.prompt.show("E", prompt.ar);
      ui.hud.subtitles.hide();
    }
    if (snapshot !== undefined) {
      const labels = snapshot.recorder.clips.map((clip, index) => `مقطع ${index + 1}`);
      ui.hud.setRecorder({
        label: snapshot.recorder.state,
        level: snapshot.recorder.clips.at(-1)?.peak ?? 0.1,
        clips: labels.length === 0 ? ["فاضي"] : labels,
        selected: snapshot.recorder.clips.findIndex((clip) => clip.id === snapshot.recorder.selected),
        help: [
          { key: "R", label: "سجّل" },
          { key: "P", label: "شغّل" },
          { key: "F", label: "فلتر" },
          { key: "E", label: "تفاعل" },
        ],
      });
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
      document.documentElement.style.setProperty("--echo-ui-scale", String(settings.uiScale));
    },
    onSelectClip: (index) => {
      game?.recorder?.selectClip(index);
    },
  });

  let game: GameHandle | null = null;

  mountGame({ canvas, ...(requestedLevel === null ? {} : { levelFile: requestedLevel }) })
    .then((handle) => {
      game = handle;
      ui.setScreen(captureMode ? (requestedScreen === null ? "playing" : (requestedScreen as never)) : "title");
      if (!captureMode) feed = startHudFeed(ui, handle);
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
        showError(error.issues.length > 0 ? "The level did not pass validation" : "The runtime could not load the level", details);
        return;
      }
      showError("The runtime failed to start", [String(error)]);
      console.error(error);
    });

  window.addEventListener("beforeunload", () => {
    if (feed !== 0) window.clearInterval(feed);
    ui.dispose();
  });
};
