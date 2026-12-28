/**
 * Starts `vite preview` for the runtime build and waits until it answers, so
 * `pnpm smoke` and `pnpm bench` are single commands.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { CAPTURE_PORT, REPO_ROOT } from "./paths.js";

export interface PreviewServer {
  readonly url: string;
  stop(): void;
}

const waitForUrl = async (url: string, timeoutMs: number): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { method: "GET" });
      if (response.ok) return true;
    } catch {
      // server not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
};

export const startPreviewServer = async (url: string): Promise<PreviewServer> => {
  const command = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const child: ChildProcess = spawn(command, ["--filter", "@echo/game-runtime", "preview", "--port", String(CAPTURE_PORT)], {
    cwd: REPO_ROOT,
    stdio: "ignore",
    shell: process.platform === "win32",
  });
  const ready = await waitForUrl(url, 30_000);
  if (!ready) {
    child.kill();
    throw new Error(`preview server did not answer at ${url} within 30s`);
  }
  return {
    url,
    stop: () => {
      child.kill();
    },
  };
};
