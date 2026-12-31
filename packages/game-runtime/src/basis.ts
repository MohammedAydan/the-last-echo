/**
 * The Basis transcoder: asking for it, and recording that we asked.
 *
 * KTX2 textures are decoded by a transcoder the engine does not bundle.
 * `basisInitialize` fetches a glue script and a wasm module, builds a worker
 * from them, and transcodes each KTX2 in that worker. Both files are served
 * from this app's own build (copied out of the `@babylonjs/core` dependency by
 * `tools/build/copy-basis-transcoder.mjs`), so a level opens with no network.
 *
 * The engine reports nothing back. `basisInitialize` returns void, and it
 * returns without doing anything at all if any of its three URLs is missing -
 * no throw, no callback, no console error (`handlers/basis.js:201`). A worker
 * that fails to start leaves every queued transcode waiting forever, so the
 * symptom of a broken transcoder is a level that never finishes loading, not an
 * error. That is why this module only starts the transcoder and why the
 * evidence that it works is `tools/build/check-basis-transcoder.ts`: a real
 * KTX2 decoded into a real texture, with a deadline.
 */
import { basisInitialize } from "playcanvas";
import { BASIS_TRANSCODER } from "./basis-urls.js";

let started = false;

/** Starts the transcoder once. Safe to call from anywhere, and it must be called before the first KTX2 asset loads. */
export const startBasisTranscoder = (): void => {
  if (started) return;
  started = true;
  basisInitialize({
    glueUrl: BASIS_TRANSCODER.glueUrl,
    wasmUrl: BASIS_TRANSCODER.wasmUrl,
    fallbackUrl: BASIS_TRANSCODER.fallbackUrl,
    numWorkers: 1,
  });
  // What was asked for, not what worked - the engine gives us nothing to record
  // about the second. The decode check is the evidence; this is only here so a
  // packaged build can be told apart from one that never called this at all.
  (globalThis as { __ECHO_BASIS__?: unknown }).__ECHO_BASIS__ = { started: true, ...BASIS_TRANSCODER };
};
