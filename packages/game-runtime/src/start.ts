/**
 * DOM wiring shared by the browser dev entry and the Tauri shell. Both call
 * this, so the two builds run identical code against the same markup ids.
 */
import { GameBootError, mountGame } from "./boot.js";
import { startBasisTranscoder } from "./basis.js";

const showError = (title: string, lines: readonly string[]): void => {
  // The window title is the one channel a check outside the app can read. A
  // frame with colours on it is compatible with a boot that died after the
  // level was built, and the installed-build smoke used to call that a pass;
  // now the window says it failed, in the title bar, where a person sees it too.
  if (typeof document !== "undefined" && !document.title.includes("failed to start")) {
    document.title = `${document.title} - failed to start`;
  }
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

const startHud = (levelId: string, entityCount: number, frameCounter: () => number): void => {
  const hud = document.getElementById("echo-hud");
  if (hud === null) return;
  hud.hidden = false;
  let lastFrames = frameCounter();
  let lastSample = performance.now();
  window.setInterval(() => {
    const now = performance.now();
    const frames = frameCounter();
    const fps = ((frames - lastFrames) * 1000) / (now - lastSample);
    lastFrames = frames;
    lastSample = now;
    hud.textContent = `${levelId} · ${entityCount} entities · ${fps.toFixed(1)} fps`;
  }, 500);
};

export const startRuntime = (): void => {
  const canvas = document.getElementById("echo-canvas");
  if (!(canvas instanceof HTMLCanvasElement)) {
    throw new Error('the host document must contain <canvas id="echo-canvas">');
  }

  const params = new URLSearchParams(window.location.search);
  const requestedLevel = params.get("level");
  // Capture mode is for screenshots: the HUD would be baked into the frame.
  const captureMode = params.has("capture");
  // Before the first asset loads, not after: a KTX2 that arrives before the
  // transcoder has a worker is queued forever, because the engine hands the job
  // to a client that does not exist yet and never re-checks. It is also silent -
  // see basis.ts - so a level that uses KTX2 would sit at "loading" with nothing
  // in the console.
  startBasisTranscoder();
  mountGame({ canvas, ...(requestedLevel === null ? {} : { levelFile: requestedLevel }) })
    .then((game) => {
      if (!captureMode) startHud(game.status.levelId ?? "unknown", game.status.entityCount, () => game.status.frameCount);
      if (game.status.warnings.length > 0) console.warn("level warnings", game.status.warnings);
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
};
