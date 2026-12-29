# template-wasm

The shape every Rust→WASM crate in this repository follows. Copy the directory,
rename it, and replace the contents. Nothing imports this crate.

## The problem it solves

Nothing. It is the template. It carries one function and one struct so that
`cargo test`, the wasm build and the `wasm-pack test` job are real rather than
placeholders. A template that CI does not build rots within a week.

## What it does not do

- It does not import the engine or any JavaScript.
- It does not keep logic on the boundary: the exported functions are thin, and the
  code that has to be right is plain Rust that `cargo test` covers.
- It takes one dependency, `wasm-bindgen`, which is the boundary itself. A real
  crate that takes another says here what it replaces.

## Run its tests

```sh
cargo test -p template-wasm                                     # the logic, natively
wasm-pack test --node crates/_template                          # the same logic, as WASM
cargo build -p template-wasm --target wasm32-unknown-unknown    # the artifact builds
```

## Why both

The crate runs native in CI and as WASM in the browser. The native tests are the
fast loop and the ones that matter; the WASM tests prove the boundary: that the
crate builds for `wasm32`, that `wasm-bindgen` exports what the TypeScript side
expects, and that the values survive the trip. A crate that passes one and fails
the other has a boundary bug, not a logic bug, and the two jobs stay separate so
that distinction is visible in CI.

## Copying it

1. `cp -r crates/_template crates/<name>` and rename the package in `Cargo.toml`.
2. Write the README first: the one problem, and what the crate explicitly does not
   do. If that second list is empty, the crate is too broad.
3. Add it to the `libraries` workflow matrix, or the `lib matrix` job will fail.
