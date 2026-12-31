/**
 * Where the Basis transcoder is served from, in one place.
 *
 * These three URLs are the whole contract between this app and the transcoder:
 * the engine fetches the glue script, builds a worker from it, and hands that
 * worker the wasm module. Nothing else in the engine points at them, so a typo
 * here is a black level rather than a compile error - and the boot check reads
 * this same object, so a check cannot pass on URLs the app does not use.
 *
 * They are relative on purpose. The desktop bundle is loaded over Tauri's custom
 * protocol and the web build can be served from a subpath; a leading slash
 * breaks both, and the failure is a 404 the engine reports as nothing at all.
 */
export const BASIS_TRANSCODER = {
  glueUrl: "basis/basis_transcoder.js",
  wasmUrl: "basis/basis_transcoder.wasm",
  // The engine refuses to initialise unless all three are set, and this repo
  // ships no asm.js build of the transcoder. Pointing the fallback at the wasm
  // glue keeps a modern WebView on the wasm path - which it takes anyway -
  // instead of refusing to start on every device because one optional file is
  // absent. The owner's call: never close the app on a device without wasm.
  fallbackUrl: "basis/basis_transcoder.js",
} as const;
