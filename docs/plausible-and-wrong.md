# Plausible and wrong

A field guide to the defect class that has cost this project the most time.

Every entry below has the same shape: **a value that looks like a measurement and is actually a fallback, an absence, or a number that belonged to something else.** None of them threw. None of them failed a test. Several of them passed every assertion in the suite. All of them produced a result that read as evidence and was not.

The reason this class is expensive is not that the bugs are hard to fix. Most are one line. The reason is that **they are believed.** A crash gets fixed in minutes. A number that looks measured gets built on, quoted in a report, and used to rule out the real cause. Two of the entries below sent the investigation in the wrong direction for hours.

The rule that prevents most of them: **a value must be able to say where it came from, and a consumer must be able to tell the difference between "measured" and "not measured."** When a field cannot distinguish those two states, it is not a measurement, it is a default wearing a measurement's clothes.

---

## The entries

### 1. `ResolvedAsset.lods` — declared, never assigned

The type declared a `lods` array. Nothing ever wrote to it. Every consumer read an empty array and correctly concluded there were no LODs, which was true of the field and false of the asset.

**The tell:** a declared field with no writer. Grep for assignment, not for declaration.

### 2. `build:lod` deleted 37 measured switch distances

A build tool rewrote the LOD table from scratch on every run, discarding 37 switch distances that had been measured and committed. The output was valid, the schema was correct, and the numbers were gone.

**The tell:** a generator whose output is committed, where the input is not the committed file. If a tool rewrites a measured artifact, the measurement must live somewhere the tool reads.

### 3. `primitives` meant enabled instances

A statistic named `primitives` counted enabled instances, not primitives. Two reports were built on it before anyone checked the units.

**The tell:** a count with no unit in its name. `primitives` is a noun; `enabledInstanceCount` cannot be misread.

### 4. `cost.jsonl` described a level it no longer matched

The committed cost artifact was stale: the writer wrote to `reports/reports/`, so the file in `reports/` was never updated. Every weld for weeks quoted a cost figure from an earlier level.

**The tell:** an artifact that is read but whose writer writes somewhere else. **A committed generated file needs a guard that fails when it disagrees with the build that would produce it** — a commit hash, a schema version, anything.

### 5. `tee` swallowed an exit code

A pipeline `... | tee log` returned tee's status, not the command's. A failing step reported success.

**The tell:** any pipeline where the interesting exit code is not the last one. `set -o pipefail`.

### 6. A histogram printed `{0: frameCount}`

The instrument reported one bucket containing every sample. It looked like a distribution.

**The tell:** a histogram with one bucket is not a distribution, it is a count. Assert the bucket count.

### 7. A scene-scale SSAO radius travelled as a universal one

An SSAO radius tuned for a 3 m interior was applied to a 90 m exterior. The effect was present, correct in its own terms, and invisible at the scale it was used.

**The tell:** a parameter with a physical unit that has no scale in its name. A radius in metres is only meaningful relative to the thing it shades.

### 8. A shadow camera fitted to 93 m while configured for 32

The shadow budget computed bounds from a 93 m extent; the camera was configured for 32. Neither value was wrong on its own. Together they meant the fit never contained the scene.

**The tell:** two numbers that must agree, computed in two places, with nothing asserting they do.

### 9. A gloss map read inverted and multiplied to nothing

`glossInvert` was a property of the map's *companion set*. A material copied the map without the flag, so the gloss read backwards and multiplied out to near-zero. The surface rendered matte and plausible.

**The tell:** a map copied without the flags that describe how to read it. **A texture is not a texture; it is a texture plus the conventions for interpreting it.**

### 10. A lattice detail normal that passed every statistic

The detail normal was present, correctly sized, correctly formatted, and contributed nothing — because it was applied at a tiling where its frequency fell below the mip level the surface sampled.

**The tell:** a map that passes every check except "does it change the pixel." Compare the frame with the map on and off, and measure the difference.

### 11. A canvas that premultiplied alpha

The cloth texture was authored straight-alpha and read premultiplied. Edges darkened, and the weave softened in a way that read as "canvas."

**The tell:** any texture whose alpha channel matters. State the convention next to the file.

### 12. A shadow bias of 0.2 over a 21.5 m depth range

The bias was tuned against a depth range that did not contain the scene. Once the range changed, the bias was wrong by an order of magnitude — but it had been "correct" for weeks because nothing in the range was ever shadowed.

**The tell:** a bias or epsilon tuned against a broken configuration. **When you fix the configuration, every constant tuned against it is suspect.**

### 13. A comment saying "across every axis" over code testing one

The budget used `Math.min(half.x, half.y, half.z)` — the smallest axis — under a comment describing a fit across all three. The code and the comment disagreed, and the comment was believed.

**The tell:** a comment that describes intent the code does not implement. Comments about *what the code does* are cheap to verify and expensive to trust.

### 14. A clone that carried the source's tiling

A material cloned from a library descriptor inherited `normalDetailMapTiling`. The surface then set its own UV units, so the detail grain landed at the wrong physical size — on exactly the two surfaces that fill the pit shots. It did not look broken; it looked like slightly wrong grain.

**The tell:** the pair to entry 9. There, a companion was **lost**; here, a companion was **carried when it should have been recomputed.** Same root: **the number belonged to the source and was used for the surface.**

### 15. A viewpoint standing inside a wall

Capture viewpoint 07 was placed at the bell tent's own coordinates. Every "tents" frame in the set was a picture of the inside of a canvas wall. Viewpoint 23 was at 3.4 m instead of the 1.7 m eye height.

**The tell:** an instrument positioned by a name rather than by the geometry. **A viewpoint is a claim about what the frame shows, and it needs checking like any other claim.**

### 16. A capture run that produced a log and no frames

A CI job exited having produced no image artifact. The run was reported as a capture. Nothing was ever looked at.

**The tell:** an artifact consumer that treats "absent" as "empty." **A missing artifact is a hard failure, not a quiet success.**

---

## The rules, collected

The asset-pipeline rules these come from are normative in
[`ASSET_PIPELINE.md`](./ASSET_PIPELINE.md); this document is the casebook, and
it is the evidence, not the rule.

1. **A field must be able to distinguish "measured" from "not measured."** `undefined` and `0` are not the same answer and must not share a representation.
2. **A count carries its unit in its name.** `primitives` → `enabledInstanceCount`.
3. **A committed generated artifact needs a staleness guard.** A commit hash, a schema version, a checksum — something that fails when the artifact disagrees with the build.
4. **Two numbers that must agree are computed in one place,** or asserted equal where they meet.
5. **A texture is a texture plus its interpretation.** Copy the map and the flags together, or recompute the flags for the surface.
6. **A number belongs to the surface, not to whatever it was copied from.**
7. **When you fix a configuration, re-derive every constant tuned against it.**
8. **The instrument is the frame.** Every agent that rendered tonight found something no assertion could. Two found their own bug in the first image.
9. **A measurement is a fact about the commit it was taken on.** Stamp it with the SHA. Three numbers tonight were wrong because the level moved underneath them.
10. **"The write landed" is not "the write isolated the effect."** Landing a change and proving which field caused the result are two different jobs.
11. **A patch is a fix only when it is on the branch that will merge.** Name the SHA and confirm it is the head.
12. **Assert the difference, not the presence.** A map, a shadow, a normal — check that turning it off changes the pixel, and by how much.

---

## The meta-lesson

Look at the split honestly:

- **Found by asking where a number came from:** 1, 2, 3, 4, 5, 6, 8, 12, 13, 14, 16.
- **Found by looking at a frame:** 7, 9, 10, 11, 15.

The second list is shorter and it is the one that matters, because **not one of those five was findable by reading code.** A gloss map that reads backwards compiles. A detail normal below the mip level is a valid texture. A canvas that premultiplies alpha is a texture that loads. A camera inside a wall renders a frame. An SSAO radius at the wrong scale is an effect that runs.

The first list all share one question: *where did this value come from, and can it tell me it wasn't measured?* The second list all share a different one: *does turning this off change the pixel, and by how much?*

**Every value in this document was plausible.** That is the whole failure mode. Plausibility is not a weak form of correctness; it is orthogonal to it, and it is the reason these survived review, tests and reports.

Two agents found their own bug in the first image they rendered tonight. Neither had found it in the code they had been reading for hours.
