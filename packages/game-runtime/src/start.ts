/**
 * DOM wiring shared by the browser dev entry and the Tauri shell. Both call
 * this, so the two builds run identical code against the same markup ids.
 */
import { GameBootError, mountGame } from "./boot.js";
import { createCreditsPanel } from "./ui/credits-panel.js";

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
    // The credit line is part of the HUD because CC BY asks for the credit to be
    // reachable where the work is used, not only in a file beside it.
    hud.textContent = `${levelId} · ${entityCount} entities · ${fps.toFixed(1)} fps · C: credits`;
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
  mountGame({ canvas, ...(requestedLevel === null ? {} : { levelFile: requestedLevel }) })
    .then((game) => {
      if (!captureMode) {
        startHud(game.status.levelId ?? "unknown", game.status.entityCount, () => game.status.frameCount);
        createCreditsPanel();
      }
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
