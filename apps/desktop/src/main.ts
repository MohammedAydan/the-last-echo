/**
 * Tauri entry point. Identical runtime to the browser build: same mountGame(),
 * same data contracts, same validation. Only the host changes.
 */
// First, so its handlers exist before any of the game's modules are evaluated.
import "./crash-surface.js";
import "@echo/game-runtime/hud.css";
import { startRuntime } from "@echo/game-runtime/start";

startRuntime();
