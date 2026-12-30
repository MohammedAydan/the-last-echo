# Measuring a captured frame

Small node scripts that read a composited screenshot and return numbers. They
exist because "it looks grey" and "it looks dark" are not findings, and twice in
one night a frame was argued about for an hour over an impression that a
histogram settled in seconds.

Run them from the repo root with `sharp` available (it is already a dependency of
the capture tool). Every script takes PNG paths as arguments and prints JSON.

```
node tools/capture/probes/frame-histogram.mjs frame.png
node tools/capture/probes/frame-regions.mjs frame.png
node tools/capture/probes/sun-profile.mjs frame-into-the-sun.png
node tools/capture/probes/sun-contribution.mjs lit.png unlit.png
node tools/capture/probes/grey-pixels.mjs lit.png unlit.png
```

## `frame-histogram.mjs`

Luminance percentiles, the fraction at or above 250 and at or below 5, and mean
saturation. The first thing to run on any frame that is being judged. A sky that
is clipping shows up as a large `clippedWhite`; a frame with no blacks shows as
`nearBlack 0.0000`.

## `frame-regions.mjs`

The same, split at 40% of the height into sky and ground. Splitting matters
because the two want opposite things from an exposure: the sky wants its gradient
kept, the ground wants its midtones placed.

## `sun-profile.mjs`

The mean luminance in rings around the brightest pixel in the upper half, which
is the sun. A disc with a continuous falloff reads as a monotone curve. A disc
clipped by the exposure reads as a flat core, a step at the disc's radius, and a
second flat shelf outside it — and that difference is what decides whether the
fault is the exposure or the sky bake.

## `sun-contribution.mjs` and `sun-contribution-boxes.mjs`

**Two frames, same camera, one with the directional lights at intensity 0.** The
per-pixel difference is the sun's own contribution, which separates "this surface
is dark because nothing reaches it" from "this surface is dark because it is
dark". In the browser:

```js
// then screenshot, set the lights to 0, screenshot again, and restore
const dir = [];
app.root.forEach(e => { if (e.light && e.light.type === "directional") dir.push(e.light.light); });
dir.forEach(l => { l.intensity = 0; });
```

The unqualified script reports the whole ground region and the distribution of
the sun's contribution; the boxes version reports four named regions so a
specific surface can be asked about.

## `grey-pixels.mjs`

The same two frames, restricted to pixels whose saturation is below 0.15, with
their luminance and how much of it is sun. This is what settled a live argument:
the grey trench floor measured **mean 153.9, 71.5% sunlit, mean sun contribution
41.9 levels** — the brightest surfaces in the ground, not the darkest — which put
the fault in the albedo rather than in the lighting and stopped a hemisphere
light being added to fix a tint.

**Read the sunlit share before concluding anything about light.** A surface with
no light in it cannot be bright.
