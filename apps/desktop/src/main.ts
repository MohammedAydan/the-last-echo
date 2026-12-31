/**
 * Tauri entry point. Identical runtime to the browser build: same mountGame(),
 * same data contracts, same validation. Only the host changes.
 */
import "@echo/game-runtime/hud.css";
import { startRuntime } from "@echo/game-runtime/start";

const beacon = (globalThis as { __BOOT_BEACON__?: (line: string) => void }).__BOOT_BEACON__;
beacon?.("module executed");
startRuntime();
beacon?.("app created");
requestAnimationFrame(() => beacon?.("first frame"));
