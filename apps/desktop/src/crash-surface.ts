/**
 * A window that cannot draw has to say why.
 *
 * Imported first, before the runtime, so its handlers are installed before any
 * of the game's modules are evaluated. The user installed a build that showed a
 * black screen for fifteen minutes and told him nothing: no error panel, no
 * console he could see, no way to report it beyond "it's black". A webview with
 * no first frame is indistinguishable from a webview whose script never loaded,
 * and that ambiguity cost an hour of guessing.
 *
 * This does not fix anything. It makes the next black window name its cause:
 * an uncaught error, a rejected promise, or a runtime that never reached ready
 * inside the watchdog. It is deliberately plain DOM and plain text - no styles
 * from the design system, no fonts, nothing that could itself fail to load.
 */

const STYLE = [
  "position:fixed", "inset:0", "z-index:2147483647", "overflow:auto",
  "margin:0", "padding:16px", "background:#100c0a", "color:#f2e6d8",
  "font:13px/1.5 ui-monospace,Menlo,Consolas,monospace",
  "direction:ltr", "text-align:left", "white-space:pre-wrap",
].join(";");

const surface = (title: string, detail: string): void => {
  let panel = document.getElementById("echo-crash");
  if (panel === null) {
    panel = document.createElement("pre");
    panel.id = "echo-crash";
    panel.setAttribute("style", STYLE);
    document.body.append(panel);
  }
  panel.textContent = `${title}\n\n${detail}\n\n${navigator.userAgent}`;
};

const describe = (error: unknown): string => {
  if (error instanceof Error) return `${error.name}: ${error.message}\n${error.stack ?? ""}`;
  try {
    return JSON.stringify(error, null, 2);
  } catch {
    return String(error);
  }
};

window.addEventListener("error", (event) => {
  surface("The app threw before it drew a frame.", describe(event.error ?? event.message));
});

window.addEventListener("unhandledrejection", (event) => {
  surface("A promise rejected and nothing caught it.", describe(event.reason));
});

// A black window is also what a runtime that never finishes booting looks like.
// Thirty seconds is far past a healthy boot and far short of fifteen minutes.
window.setTimeout(() => {
  const status = (window as unknown as { __ECHO_APP__?: { state?: string } }).__ECHO_APP__;
  if (status?.state === "ready") return;
  surface(
    "The app never reached ready.",
    `state: ${status?.state ?? "absent"}\n` +
      "If this is the only text on screen, the script loaded and the game did not start. " +
      "If the screen is black with no text at all, the script itself did not load.",
  );
}, 30_000);
