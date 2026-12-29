# @echo/terrain

The ground's shape, as a function of x/z, with no engine and no mesh.

## The problem it solves

Every prop, every footstep and every shadow in this game needs to know how high
the ground is at a point, and the ground is not a plane: it carries relief, and
the dig cuts holes in it. Answering that question is arithmetic over a heightfield
and a periodic noise field. It was answered inside `packages/game-runtime`, in
files that also import PlayCanvas, so nothing outside the runtime could ask it and
no test could run it without a browser.

This package holds the noise the heightfield is built from. The relief and the cut
floors follow, moved the same way.

## What it does not do

- It does not import an engine, create a mesh, a texture or a material.
- It does not know about levels, manifests or props. It takes numbers and returns
  a height.
- It does not build the heightfield yet; it is the noise underneath it.

## Run its tests

```sh
pnpm --filter @echo/terrain test
pnpm --filter @echo/terrain typecheck
```

## Dependencies

None. The noise is a hash and four lerps and was already written in this repo; the
`noise` crate is the reuse target when this moves to Rust, and it is not pulled in
while the TypeScript version is the one under test.

## Where it came from

`packages/game-runtime/src/visuals/textures.ts`, moved unchanged. That file keeps
the texture builders, which do need the engine, and imports `fbm` from here.
