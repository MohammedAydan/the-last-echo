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

## The content budget

The frame above has a budget and the content inside it had none. That gap is how
the level got where it is: `structure:pit_main` drew **109,164 triangles** when
the question was first asked and draws **59,744** today, and **there was no
recorded budget it was chosen against either time** - not in this document, not
in the phase backlog, not in the plan. It arrived one reviewed structure at a
time, and nobody ever saw the total.

So this table is the allocation the frame was missing. The triangle figures are
**derived, not captured**: props and sandbags from the asset registry times the
level's placed instances, and the structures from a headless run of the builders
against the level's own structure array, summing each node's index count. The
draw figures are the shape of the last committed artifact (`822d928`) and are not
today's numbers.

Two figures moved while this document was being written and both are worth
recording. The pit was first put at 109,164 from the builders' constants; the
headless run says **59,744**, and the difference is exactly the 49,420 triangles
that the lump bands and the displacement removed from it - the 109,164 was a
pre-change number quoted after the change landed. That is the mistake this
document exists to stop, made in this document.

| Category | Triangles now | Triangle budget | Standing | Draws now (forward) | Draw budget (forward) |
|---|---|---|---|---|---|
| Ground | 3,336 | 5,000 | under | 1 | 2 |
| Structures | 89,596 | 120,000 | under | 83 visible instances (822d928) | 80 |
| Props | 149,101 (41,618 with every tier at its lightest) | 120,000 | **over, and fixed on paper** | 33 visible instances (822d928) | 96 |
| Sandbags | 30,100 (tiers pending) | 20,000 | **over, fix approved** | 86 (822d928) | 20 |
| Player | 14,318 | 15,000 | under | 1 | 2 |
| **Total** | **286,451 (178,968 at that ceiling)** | **280,000** | **over by 6,451 today; 101,032 under only at the ceiling** | **343 measured on a branch, 244 forward + 99 shadow** | **282 total, 200 forward + 82 shadow** |

**Measured before the valley, the village and the Sphinx.** The scene gained a
valley falling forty metres to the plain, a village of forty-six mudbrick houses
at 041, the Sphinx at 391 metres and a plain of palm groves since these rows were
taken. None of them is placed through the level file - it still reads the same
142 entities and 27 structures - because all three are built in code, so the
counts above are the counts of a scene that is no longer the one on main. Those
three land in the next artifact and this table is re-derived then. **The same
applies to the draw column: 120 forward and 137 shadow are stale for the same
reason, and for one more - the sun moved.**

### The sun, and the pose that cannot judge it

**The sun is at azimuth 117 degrees and elevation 22**, from `SUN_AZIMUTH_DEG` and
`SUN_ELEVATION_DEG` in `packages/game-runtime/src/visuals/site.ts`. That is the
December sunrise at Giza, and it is right physically. Boot can take the azimuth
from the sky file that actually lights the scene instead, so 117 is the default
and not always the number in force.

**The spawn faces 306 degrees, so the sun is behind the player.** Every `00-spawn`
frame is front-lit: there is no cast shadow in it that could be judged, and a
frame that shows no shadow is not evidence that the shadows are wrong. `01-shadow`
is the pose for that question. Until it exists, any claim about shadow quality
rests on a frame that could not have shown it.

### What this budget is measured against

**The triangle and draw allocations are per-frame totals of what the scene
holds, so they do not depend on a pose.** The figures beside them are not
pose-independent, and this is where the document has been wrong: **the draw
column is a spawn-frame reading**, and the spawn pose is the lightest of the
poses the player actually walks.

Measured across seven walk poses, with the ground properly in the depth buffer:

- **all 37 assets together are 1.32 percent of the spawn frame and 4.6 percent
  averaged across the walk** - about 3.5 times heavier, because the camp poses
  are where the props are. The props line should be judged on the walk figure,
  not the spawn one.
- **the two biggest objects at spawn are not the two biggest in the walk, and one
  of the spawn figures was measured through the ground.** The pit read 9.87
  percent at spawn and **0.91 percent** with the ground in the buffer; the trench
  4.68 and **0.39** - from a 1.8 m eye both cuts sit below their own rims, and
  what is seen is the far wall above the rim line. Meanwhile `crate_03` goes from
  0.18 percent at spawn to **2.38 mean and 14.0 peak**, and `tent_a` peaks at
  **14.7**.

**So a share of one frame at one pose is a reading, not a budget.** Any allocation
in this document reasoned from spawn coverage alone was reasoned from the wrong
pose, and the pit's own pixel arithmetic - 0.2 m quads at 4.2 pixels - is a spawn
figure where the pit is at its largest; across the walk it covers about a tenth
as much, so a face reduction is safer there than that figure implies.

**The total is stated twice on purpose: 286,451 today, which is 6,451 over the
280,000 line, and 178,968 with every tier at its lightest. Neither cancels the
other.** A budget that is over today and under at a ceiling is two facts, and
this document keeps both until a frame reports where between them the scene
actually sits.

**The LOD saving is 107,483 triangles, not the 109,911 first quoted.** The larger
figure came from the registry's tier triangle counts, and at the time 79 of those
rows were the budget the build asked for rather than what the build produced -
the simplifier has a floor it cannot go below, so several tiers that claim 300
triangles ship 400 to 480. Those rows have since been refreshed against the
files (`471d269`), and one asset was rebuilt rather than relabelled: the broom's
lightest tier was shipping 1,436 triangles and now ships 475 (`30ef8ff`).
Measured against the shipped tiers on main the saving is **2,428 triangles
smaller, a 2 percent overstatement**.

**That saving is a ceiling, not a forecast.** The switch landed in `aec20d9` and
picks a tier from each asset's measured one-pixel surface error with hysteresis,
so an instance only reaches its lightest tier once it is past that tier's switch
distance; the saving at a given pose is what a frame reports, and no frame has
reported it since the switch went in.

**The standing column is the point of the table.** Props at 149,101 against a
120,000 line is not a deficit to be cut - the LOD switch is approved and scoped,
it saves up to 107,483 triangles, all of it inside the props line, and with every
tier at its lightest the props line reads about 41,618. A budget that cannot tell "over and stuck" from
"over and already fixed on paper" sends someone cutting the props the switch is
about to handle. The sandbags are the same shape at a smaller size: over by
10,100, with tiers approved and a merged distance row to go with them.

**The draw column is of two vintages and neither is today's number per category.**
The four category counts are the shape of the `822d928` artifact; the total is a
fresh run whose tree is not recorded. They are here to show where the draws sit,
not to be quoted as the current frame - the artifact that will replace both has
not been regenerated, and until it is, no per-category draw figure in this
document should be read as a measurement of the tree you are looking at.

**The draw budget is set below where the frame is today, on purpose.** Three
hundred and forty-three draws with ninety-nine of them in the shadow pass is
already the binding constraint: the frame gives CPU render submission 3 to 5 ms,
which is 8.7 to 14.6 microseconds per draw at today's count. Nobody has measured
that per-draw cost, so this document does not assert it - but a triangle budget
that lets the draw count double is a budget for the wrong quantity, and 280 is
where the count has to come down to for the submission band to have any headroom.

**Sandbag tiers are 350, 250 and 80 triangles**, which is the ladder
`docs/PHASE_1_BACKLOG.md` already specified and which was never built; the L0 has
since been rebuilt at 350. Build that ladder, not one computed from a ratio.

**Measured milliseconds are owed and they are owed by a qualifying device, not by
a lane.** No agent on this project can produce them: the rules below forbid
quoting a non-qualifying capture, and the owner has not run this build and does
not want his machine used for it. So the qualifying run is owed to him and
happens when he takes it, not before - that is a plan with an owner, not a
limitation. Until it happens this budget is the gate, and every addition is
measured against it in triangles and draws rather than in milliseconds nobody
has.

## The player

The player is the one asset that is always near the camera and always drawn once.
In third person the camera sits three or four metres off the body; in first
person the body is not drawn at all. There is no distance at which the player
becomes a candidate for a lower tier, so **its budget is its source tier, 14,318
triangles**, and an LOD saving on it would be a saving on nothing.

That is **3.6 times the median per-asset budget** in
`assets/manifests/library-sources.json` (104 entries with a budget, median
4,000) and **well below its 40,000 maximum**. So the per-asset rule does not flag
the player as impossible; it flags it as expensive, which it is. Those budgets
were written for placed props - things that appear many times, that can be
culled, and that are read at a distance. The player is none of those, and the
reason its line is separate is the reason, not the ratio.

The LODs being built for the character are for **other** characters - NPCs,
remote players, whoever comes next - and belong on their own line if and when one
exists. They are not headroom against the player.

Its share of the frame is stated here as a **measurement** once `pnpm cost` can
measure it, which is when the character lands. Until then this line is a number
with its reason attached, and it says so rather than presenting an estimate as a
reading.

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
