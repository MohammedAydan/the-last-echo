# Babylon comparison scene

The engine gate in the production plan (section 2.6) compares two engines on
the same content. This package is the second engine's half of that comparison.

## What it is

The same level manifest the runtime reads (`levels/giza/GIZA_FIELD_BASE.level.json`,
served through the same Vite data plugin), built with Babylon:

- the plateau, 800 by 120 metres, subdivided at the same two metres;
- the cuts as a floor and four inward faces, so the pit is a hole and not a box;
- the structures as boxes at the manifest's own sizes;
- the props as one prototype per asset with one instance per placement, so the
  draw-call comparison is about the dressing and not about the code;
- the same light rig: one directional sun at 1.05, one hemispheric fill at 0.12,
  a 2048 shadow map;
- the same camera: the level's spawn, 68 degrees vertical field of view.

It is **not** the game. It draws footprints, not scanned meshes, because what is
being compared is the cost of a frame and not the fidelity of an asset. Any
number it produces is a number about this scene.

## What it measures

`pnpm bench:babylon` drives this scene in headless Chrome for the same window
`pnpm bench` uses and writes a `BenchmarkReport` — the same contract, the same
fields, the same qualification rules, in `reports/benchmark-babylon-<stamp>.json`.
Put the two reports side by side:

| | runtime (`pnpm bench`) | comparison (`pnpm bench:babylon`) |
|---|---|---|
| engine | PlayCanvas | Babylon |
| average FPS | | |
| 1% low | | |
| p99 frame time | | |

Neither report claims a frame rate on the target machine. Both name the
renderer they ran on, and a software rasteriser disqualifies both.

## Run it

```bash
pnpm --filter @echo/babylon-scene build
pnpm bench:babylon -- --duration-ms 60000
```
