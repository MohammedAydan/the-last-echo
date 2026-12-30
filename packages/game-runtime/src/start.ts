/**
 * DOM wiring shared by the browser dev entry and the Tauri shell. Both call
 * this, so the two builds run identical code against the same markup ids.
 */
import { GameBootError, mountGame } from "./boot.js";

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
    hud.textContent = `${levelId} · ${entityCount} entities · ${fps.toFixed(1)} fps`;
  }, 500);

};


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
  // Capture mode is for screenshots: the HUD would be baked into the frame.
  const captureMode = params.has("capture");
  mountGame({ canvas, ...(requestedLevel === null ? {} : { levelFile: requestedLevel }) })
    .then((game) => {
      if (!captureMode) startHud(game.status.levelId ?? "unknown", game.status.entityCount, () => game.status.frameCount);
      // `?debug=1` opens it at boot, which is what the harness uses. F3 and the
      // backtick toggle it anywhere else, because the desktop build has no query
      // string to put a parameter in and the person who reports "still slow" is
      // running that build.
      const debugPanel = startDebugPanel(canvas, {
        glRenderer: game.status.glRenderer,
        drawCalls: () => game.app.stats.drawCallCount,
        frameCount: () => game.status.frameCount,
      });
      if (params.has("debug")) debugPanel.setVisible(true);
      window.addEventListener("keydown", (event) => {
        if (event.key !== "F3" && event.key !== "`") return;
        event.preventDefault();
        debugPanel.toggle();
      });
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
