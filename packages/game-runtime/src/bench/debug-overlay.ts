/**
 * On-screen readout for a machine nobody can attach a debugger to.
 *
 * `?debug=1` mounts it and nothing else does, so play and every capture are
 * byte-for-byte the build they were. It reads the engine once every 250 ms and
 * writes four lines of text, which is small enough that the frame time it
 * reports is still the frame it is reporting on.
 *
 * It exists because a frame rate could not be reproduced anywhere we could
 * measure: the same build draws at a hundredth of its cost on our cards, and
 * the two facts that decide that question - which rasteriser the browser
 * actually chose, and the size it chose to draw into - are both invisible
 * without a console. Asking the player to open devtools is a worse ask than
 * sending them a link.
 */
import type { Application } from "playcanvas";

export interface DebugOverlay {
  readonly element: HTMLElement;
  dispose(): void;
}

/** How often the text is rewritten. Four times a second is readable and cheap. */
const REFRESH_MS = 250;
/** Frames the median is taken over: about a second at 60, an age at 1 fps. */
const WINDOW_FRAMES = 60;

const median = (values: readonly number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

/** The rasteriser the context actually got, not the one the machine has. */
const rendererName = (app: Application): string => {
  const gl = (app.graphicsDevice as unknown as { gl?: WebGL2RenderingContext }).gl;
  if (gl === undefined) return "no gl context";
  const info = gl.getExtension("WEBGL_debug_renderer_info") as { UNMASKED_RENDERER_WEBGL: number } | null;
  return String(gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER));
};

/**
 * What the device will and will not hold, because a half-float or float render
 * target decides which of the frame's passes exist at all, and a capability
 * that quietly reads false is a different frame rather than a slower one.
 */
const capabilities = (app: Application): string => {
  const device = app.graphicsDevice as unknown as {
    textureHalfFloatRenderable?: boolean;
    textureFloatRenderable?: boolean;
    maxTextureSize?: number;
  };
  return `halfFloat ${String(device.textureHalfFloatRenderable)}  float ${String(device.textureFloatRenderable)}  maxTex ${String(device.maxTextureSize)}`;
};

export const mountDebugOverlay = (app: Application, canvas: HTMLCanvasElement): DebugOverlay => {
  const element = document.createElement("div");
  element.id = "echo-debug";
  element.setAttribute("aria-hidden", "true");
  element.dir = "ltr";
  // Inline rather than a stylesheet: this must not change how anything else is
  // drawn, and a rule added to the app's CSS could.
  element.style.cssText = [
    "position:fixed",
    "inset-block-start:12px",
    "inset-inline-start:12px",
    "z-index:30",
    "pointer-events:none",
    "white-space:pre",
    "color:#e8ddc6",
    "background:#000000b8",
    "border:1px solid #c9b68f59",
    "border-radius:6px",
    "padding:8px 10px",
    "font:12px/1.45 ui-monospace,SF Mono,Menlo,monospace",
    "text-align:left",
  ].join(";");
  document.body.appendChild(element);

  const renderer = rendererName(app);
  const caps = capabilities(app);
  const frameMs: number[] = [];
  let last = performance.now();
  let paintedAt = 0;

  const paint = (): void => {
    const rect = canvas.getBoundingClientRect();
    const ms = median(frameMs);
    element.textContent = [
      `renderer  ${renderer}`,
      `gl caps   ${caps}`,
      `canvas    ${canvas.width}x${canvas.height} backing  ${Math.round(rect.width)}x${Math.round(rect.height)} css  dpr ${window.devicePixelRatio}`,
      `frame     ${ms.toFixed(1)} ms  (${ms > 0 ? (1000 / ms).toFixed(1) : "0.0"} fps)  median of ${frameMs.length}`,
      `switches  ?shadows=0   ?sky=off   ?bloom=off   ?post=1   ?fog=volumetric`,
    ].join("\n");
  };

  const onUpdate = (): void => {
    const now = performance.now();
    frameMs.push(now - last);
    last = now;
    if (frameMs.length > WINDOW_FRAMES) frameMs.shift();
    if (now - paintedAt < REFRESH_MS) return;
    paintedAt = now;
    paint();
  };

  paint();
  app.on("update", onUpdate);

  return {
    element,
    dispose: () => {
      app.off("update", onUpdate);
      element.remove();
    },
  };
};
