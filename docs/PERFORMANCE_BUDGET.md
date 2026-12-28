# Performance budget and measurement protocol

Target: 60 FPS at 1080p on a GTX 1650 4 GB. That is a measurement target, not a
guarantee (AGENTS.md). The dev machine is Ryzen 5 5600H / GTX 1650 4 GB / 24 GB.

## Budget (plan section 7.3)

| Resource | Initial budget |
|---|---|
| Frame time at 60 FPS | 16.67 ms |
| CPU gameplay + scripting | 5–7 ms |
| CPU render submission | 3–5 ms |
| GPU rendering | 8–13 ms |
| VRAM working set | 2.5–3.2 GB |
| Texture resolution | 1K average, 2K hero, 4K rare |
| Dynamic shadow-casting lights | 1–3 |
| Loaded rooms | current room + neighbour |

Quality presets: Low (720–900p render scale, 512/1K textures), Medium (1080p,
1K/2K), High (1080p only if the GPU measurement allows it).

## What the harness measures

`pnpm bench` drives the built runtime in Chrome for a fixed window and writes
`reports/benchmark-<timestamp>.json`:

- average FPS over the measured window (warm-up excluded);
- 1% low: mean FPS of the slowest 1% of frames;
- frame-time p50, p95, p99, min, max;
- JS heap at start and end, and its growth;
- the WebGL renderer string, vendor, canvas size, device pixel ratio, core count.

## What it cannot measure

A web page cannot see VRAM or GPU frame time. Those come from PresentMon or the
GPU vendor tooling on the Windows machine. The report says so; it does not invent
the numbers.

## Honesty rules

1. A report records the renderer it ran on. `environment.hardwareGpu` is false
   when the string names SwiftShader, llvmpipe, softpipe or another software
   rasteriser.
2. `qualification.qualifiesAsTargetBenchmark` is false in that case, with the
   reason attached. `pnpm bench --strict` exits 2 instead of 0.
3. Numbers from a non-qualifying capture are never quoted as performance results.
   They exist to prove the harness works.
4. A benchmark run must be the same build the player gets: `pnpm build` first,
   then `pnpm bench` against the preview server.
5. Ten minutes is the default window (plan 13.3). Shorter windows are allowed for
   harness checks and must be labelled as such.

## Soak and leak checks

Plan section 13.3 also asks for RAM/VRAM at load, 10 minutes, 30 minutes, at a
level transition and at exit, plus repeated transitions. Phase 0 has one level
and no transitions, so only the 10-minute figure is meaningful today. The
30-minute soak and the transition loop belong to Phase 5, when a second level
exists.
