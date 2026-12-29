# Plausible and wrong

A field guide to the defect class that has cost this project the most time.

Every entry below has the same shape: **a value that looks like a measurement and is actually a fallback, an absence, or a number that belonged to something else.** None of them threw. None of them failed a test. Several of them passed every assertion in the suite. All of them produced a result that read as evidence and was not.

The reason this class is expensive is not that the bugs are hard to fix. Most are one line. The reason is that **they are believed.** A crash gets fixed in minutes. A number that looks measured gets built on, quoted in a report, and used to rule out the real cause. Two of the entries below sent the investigation in the wrong direction for hours.

The rule that prevents most of them: **a value must be able to say where it came from, and a consumer must be able to tell the difference between "measured" and "not measured."** When a field cannot distinguish those two states, it is not a measurement, it is a default wearing a measurement's clothes.

This document is the **casebook**: what went wrong and how it was found. The normative rules for asset handling live in `docs/ASSET_PIPELINE.md`. If you are here for the rule, go there. If you are here because you do not believe a rule is worth following, read on.

---

## The entries

### 1. `ResolvedAsset.lods` — declared, never assigned

The type declared a `lods` array. Nothing ever wrote to it. Every consumer read an empty array and correctly concluded there were no LODs, which was true of the field and false of the asset.

**The tell:** a declared field with no writer. Grep for assignment, not for declaration. Same shape as entry 18.

### 2. `build:lod` deleted 37 measured switch distances

A build tool rewrote the LOD table from scratch on every run, discarding 37 switch distances that had been measured and committed. The output was valid, the schema was correct, and the numbers were gone.

**The tell:** a generator whose output is committed, where the input is not the committed file. If a tool rewrites a measured artifact, the measurement must live somewhere the tool reads.

### 3. `primitives` meant enabled instances

A statistic named `primitives` counted enabled instances, not primitives. Two reports were built on it before anyone checked the units.

**The tell:** a count with no unit in its name. `primitives` is a noun; `enabledInstanceCount` cannot be misread.

### 4. A writer that wrote somewhere the reader does not read

A cost step wrote to `reports/reports/` while the artifact was read from `reports/`. The step succeeded, the file was written, and the path anyone would look at was untouched.

**The tell:** a writer and a reader that each name their path separately. **Assert the path once, in one place, and let both use it.** A step that writes successfully somewhere nobody looks is indistinguishable from a step that did nothing.

### 5. A committed artifact with no staleness guard

The committed `cost.jsonl` described a level it no longer matched, because the level moved underneath it and nothing recorded which build produced it. Every weld for a period quoted a cost figure from an earlier state.

**The tell:** a committed generated file with no stamp identifying the input it came from. **A commit hash, a schema version, a checksum — something that fails when the artifact disagrees with the build that would produce it.** Entries 4 and 5 are separate bugs with the same symptom: a file that exists and does not describe what it claims.

### 6. `tee` swallowed an exit code

A pipeline `... | tee log` returned tee's status, not the command's. A failing step reported success.

**The tell:** any pipeline where the interesting exit code is not the last one. `set -o pipefail`.

### 7. A histogram printed `{0: frameCount}`

The instrument reported one bucket containing every sample. It looked like a distribution.

**The tell:** a histogram with one bucket is not a distribution, it is a count. Assert the bucket count.

### 8. A scene-scale SSAO radius travelled as a universal one

An SSAO radius tuned for a 3 m interior was applied to a 90 m exterior. The effect was present, correct in its own terms, and invisible at the scale it was used.

**The tell:** a parameter with a physical unit that has no scale in its name. A radius in metres is only meaningful relative to the thing it shades.

### 9. A shadow camera fitted to 93 m while configured for 32

The shadow budget computed bounds from a 93 m extent; the camera was configured for 32. Neither value was wrong on its own. Together they meant the fit never contained the scene.

**The tell:** two numbers that must agree, computed in two places, with nothing asserting they do.

### 10. A gloss map read inverted and multiplied to nothing

`glossInvert` was a property of the map's *companion set*. A material copied the map without the flag, so the gloss read backwards and multiplied out to near-zero. The surface rendered matte and plausible.

**The tell:** a map copied without the flags that describe how to read it. **A texture is not a texture; it is a texture plus the conventions for interpreting it.**

### 11. A detail normal that was visible and wrong

The lattice detail normal was present, correctly sized, correctly formatted, and every statistic about it was healthy. **In the frame it read as woven cloth on the ground.** It was not invisible — it was doing something, and the thing it was doing was the wrong thing.

**The tell:** a check that asserts a map *exists* rather than asserting what it *does*. Statistics about a texture describe the texture; only the frame describes the surface. **"Passes every statistic, wrong in the picture" is the harder case than "invisible", because there is no gap to notice.**

### 12. A canvas that premultiplied alpha

The cloth texture was authored straight-alpha and read premultiplied. Edges darkened, and the weave softened in a way that read as "canvas."

**The tell:** any texture whose alpha channel matters. State the convention next to the file.

### 13. A shadow bias of 0.2 over a 21.5 m depth range

The bias was tuned against a depth range that did not contain the scene. Once the range changed, the bias was wrong by an order of magnitude — but it had been "correct" for weeks because nothing in the range was ever shadowed.

**The tell:** a bias or epsilon tuned against a broken configuration. **When you fix the configuration, every constant tuned against it is suspect.**

### 14. A comment saying "across every axis" over code testing one

The budget used `Math.min(half.x, half.y, half.z)` — the smallest axis — under a comment describing a fit across all three. The code and the comment disagreed, and the comment was believed.

**The tell:** a comment that describes intent the code does not implement. Comments about *what the code does* are cheap to verify and expensive to trust.

### 15. A clone that carried the source's tiling

A material cloned from a library descriptor inherited `normalDetailMapTiling`. The surface then set its own UV units, so the detail grain landed at the wrong physical size — on exactly the two surfaces that fill the pit shots. It did not look broken; it looked like slightly wrong grain.

**The tell:** the pair to entry 10. There, a companion was **lost**; here, a companion was **carried when it should have been recomputed.** Same root: **the number belonged to the source and was used for the surface.** The rule is in `ASSET_PIPELINE.md`.

### 16. A viewpoint standing inside a wall

Capture viewpoint 07 was placed at the bell tent's own coordinates. Every "tents" frame in the set was a picture of the inside of a canvas wall. Viewpoint 23 was at 3.4 m instead of the 1.7 m eye height.

**The tell:** an instrument positioned by a name rather than by the geometry. **A viewpoint is a claim about what the frame shows, and it needs checking like any other claim.**

### 17. A capture run that produced a log and no frames

A CI job exited having produced no image artifact. The run was reported as a capture. Nothing was ever looked at.

**The tell:** an artifact consumer that treats "absent" as "empty." **A missing artifact is a hard failure, not a quiet success.**

### 18. A reference that resolves only in the author's tree

Three times in one night, from three different agents:

- `ResolvedAsset.lods` — declared, never assigned (entry 1).
- A patch that imported an untracked `ground-tone.ts`. It applied, and the import resolved to nothing.
- A `package.json` script pointing at a `player-shots.ts` that was never committed.

**Each resolved in the tree it was written in and in no one else's.** The build that mattered was the one on a clean checkout, and none of these was ever tested there.

**The tell:** a name that is never asserted to exist. **A patch is not verified because it applies; it is verified because it applies and then builds from a clean tree.** The author's working directory is the one environment that cannot test this.

### 19. An abort that discarded more than the step it was undoing

A rebase refused to start. The reflex was `git rebase --abort`. It moved `HEAD` back to a stale fixup commit and **four of six commits vanished from the branch** — silently, with no error, on a machine whose only copy was that clone. They were recoverable from the reflog, and that is luck rather than design.

**The tell:** **an abort is a write.** It is not an undo, and it does not restore "the state before the command I just ran" — it restores whatever the repository thinks the operation started from, which may be older than the thing you were protecting. **Before any abort or reset, know the SHA you are standing on and the SHA you want to end on.** On a branch with no remote to compare against, `git log` is the only witness, and it has to be read before the write, not after.

### 20. A signature that returns the answer minus what the caller needs

`CollisionWorld.surfaceAt` returned a surface kind. Anything that was not a collider returned `"sand"` — including the pit floor, the spoil heap and the trench floor. The cause was one type: the scene's ground was `(x, z) => number`, a height function, so **the surface kind was discarded at the boundary** even though the renderer already had `GroundSurface { kind, material }` regions for the plateau, the trampled clearing and the mud pools.

Nothing errored. Every caller got a plausible string.

**The tell:** a function whose return type is narrower than the question its callers are asking. **A height is not a ground sample.** When the answer a caller needs is being reduced to the one field someone happened to have at hand, the fallback is silently plausible — which is the worst kind of fallback. Pass the sample, not the field.

### 21. Two textures at a commensurate ratio read as one texture

The ground's detail normal sat at exactly **four** repeats of the base tile. Two textures, two scales, and the eye saw **one texture at the base period** — a countable 1.2 m repeat across the whole foreground, which was the loudest defect in every frame.

Move the detail to **3.7×** and the grids coincide every tenth tile instead of every one: the countable repeat goes to **12 m**. The detail size barely moves, 0.30 → 0.32 m.

**The tell:** an integer ratio between two procedural scales. **Commensurate scales are the same scale wearing a disguise.** Where the engine offers no rotation, an incommensurate ratio is the lever.

### 22. `git add -A` swept a held file into a commit

A file that was deliberately being held back was staged and committed by a `git add -A`, three commits before the commit that would have justified it. It was dead code, so nothing behaved wrongly — but the file landed early and the reason for holding it was lost.

**The tell:** **`git add -A` is a write, and it stages everything, including what you decided not to send.** Stage by name. An abort and a `add -A` are both writes that reach further than the step they appear to be.

### 23. A modular walk that reads as random in the source and is a lattice on the ground

The pit floor placed 46 gravel chips with:

```
across = ((i * 73) % 31) / 31 - 0.5
along  = ((i * 47) % 29) / 29 - 0.5
size   = 0.04 + ((i * 19) % 7) / 7 * 0.09
```

Three modular walks with coprime multipliers. **In the source it reads as a scatter. On the ground it is a quasi-grid**: the steps are fixed, so the points tile the space evenly and the eye finds the regularity immediately. The sizes cycled through exactly **seven** values, and every third chip was the palest material in the scene, so the floor read as evenly littered with bright points.

It was diagnosed as a bad texture, then as an aliasing bug, before anyone read the loop. **Both of those were plausible and both were wrong.**

**The tell:** `%` used to fake randomness. **A modulus is a cycle, not a hash.** If you want a scatter, hash the index — and use the hash that already exists in the project rather than writing a second one.

**And the second half of the same defect:** a rounded lump of sand reads **40–50 luminance above a flat raked floor beside it**, because its top faces the sun square-on while the floor is at a grazing angle. **That is why there were more bright points than there were pale chips**, and it is true of any prop added to a lit surface.

### 24. A constant tuned against the fallback path

The cloth's yarn pitch was set to 3.5 mm from a procedural canvas field that was generated in code. **That field never renders.** The canvas slot is bound to a scanned material and `adoptMaps` swaps in the scan's maps, so the procedural field is only the fallback when the library is absent. The constant was derived from a map that is not the map that draws.

The correct number came from the scan's own published swatch: **269 mm across the tile, so the UV scale has to be 0.538 m.** The old constant made the weave 1.25× too coarse; the one before it made it 2.15× too fine, which is why the canopy had no visible weave at all.

**The tell:** a constant with a derivation that names a code path rather than an asset. **Ask which map actually binds, not which map exists.** A fallback path is the most dangerous thing to measure against, because it is real code, it produces a plausible number, and nothing renders it.

### 25. A property of the rendered thing that is not a property of any single file

The tent's cloth was **2.0× too coarse** and its lining **4.2× too coarse**. Both numbers were knowable, and neither was recorded anywhere, because:

**the cloth's physical scale is the runtime material's UV tiling multiplied by the mesh's UV span** — one number in a shader, one number in a GLB, and neither file alone tells you what the cloth looks like. The GLB carries no textures at all; every material in it is a name with no maps.

So the answer to "is the tent coarse?" was in two places at once, and nobody could say.

**The tell:** any property of the rendered result that is computed from two files. **It cannot be validated by reading either one.** Record the derived number somewhere — a physical scale, a metres-per-tile figure — so the next person checks a fact instead of multiplying two guesses.

### 26. A record of provenance is also a record of scale

The same texture's physical size looked unrecorded: no bake size in the catalogue, no dimension in the GLB. It was recorded — **in the licence record**, which named the source asset as a specific published scan whose own metadata gives the photographed surface as 26.9 × 26.7 cm and the master as 8129 × 8082. The odd 1024 × 1018 was never a crop; it is that master's exact 1k downsample.

**So the fix is not "record the scale", it is "record the provenance"** — and provenance is a much easier habit to keep, because it pays twice: it tells you where the asset came from and how big it is.

**The tell:** an asset with a name and a licence but no lineage. **A licence record that names the source is a measurement waiting to be looked up.**

### 27. A primitive with no UVs does not fail, it renders flat

The tent's guy ropes were **256 triangles with `POSITION` only** — no `TEXCOORD_0`. No rope material could ever map onto them, so they rendered as flat dark wires, and everyone who looked at them concluded the material was wrong.

**The tell:** a surface that reads as flat colour and a material that reads as fine. **The defect hides inside the material's apparent failure**, which is why it survives so long. Check the mesh has UVs before blaming the shader.

### 28. A hand-authored copy of generated data is a stale copy

Colliders had been written by hand next to a manifest that generates the level. `tent_a_body` sat at z 8.5–11.5; `tent_a` is at z 14.6. And `spoil_body` would have stood inside a new ramp and blocked the one slope the player is meant to climb.

**Both were correct when written.** They stopped being correct when the level moved, and nothing connected them to the thing they described.

**The tell:** two sources for one fact where neither is derived from the other. **The fix is not to update the copy — it is to generate it, or to audit it against the source on every build.** A copy with no link to its original is a fact with an expiry date nobody wrote down.

### 29. A mesh without normals does not look faceted, it looks like a bad material

29 primitives across 21 props had no `NORMAL`. PlayCanvas defines `Mesh.calculateNormals()` and **never calls it** — one definition, zero call sites — so a mesh without normals reaches the shader without one.

**That is not flat shading. It is a surface that cannot answer the sun at all.** It reads as a material fault, which is why nobody had looked at the mesh.

**The tell:** the sibling of the missing-UV case. **A primitive missing an attribute does not fail; it renders plausibly and the blame lands on the shader.** Check the mesh carries what the material consumes before touching the material.

### 30. One file holding two meanings

The capture instrument's pose table had a `y` that was **sometimes a ground height and sometimes a final eye height**, with a single `+1.7` added to all of them. Viewpoint 07 ended up 1.3 m inside a tent; 23 was at 3.4 m; 16, 17 and 22 were each exactly 1.7 m too high.

**Two files holding one meaning each is a design. One file holding two meanings is the bug** — and the same bug is not present in the player instrument, which keeps a `+1.7` precisely because there `y` always means the ground.

**The tell:** a field whose meaning depends on which row you are reading. **A convention is only a convention if it holds for every value in the field.**

---

## The rules, collected

1. **A field must be able to distinguish "measured" from "not measured."** `undefined` and `0` are not the same answer and must not share a representation.
2. **A count carries its unit in its name.** `primitives` → `enabledInstanceCount`.
3. **A path is named once.** A writer and a reader must not each hold their own copy of where the file lives.
4. **A committed generated artifact needs a staleness guard.** A commit hash, a schema version, a checksum — something that fails when the artifact disagrees with the build.
5. **Two numbers that must agree are computed in one place,** or asserted equal where they meet.
6. **A texture is a texture plus its interpretation.** Copy the map and the flags together, or recompute the flags for the surface.
7. **A number belongs to the surface, not to whatever it was copied from.** Normative rules in `docs/ASSET_PIPELINE.md`.
8. **When you fix a configuration, re-derive every constant tuned against it.**
9. **A patch is verified on a clean checkout, not in the tree it was written in.**
10. **The instrument is the frame.** Every agent that rendered tonight found something no assertion could. Two found their own bug in the first image.
11. **A measurement is a fact about the commit it was taken on.** Stamp it with the SHA. Three numbers tonight were wrong because the level moved underneath them.
12. **"The write landed" is not "the write isolated the effect."** Landing a change and proving which field caused the result are two different jobs.
13. **A patch is a fix only when it is on the branch that will merge.** Name the SHA and confirm it is the head.
14. **Assert the difference, not the presence.** A map, a shadow, a normal — check that turning it off changes the pixel, and by how much. Presence is a statistic; difference is evidence.
15. **An abort is a write.** Before an abort or a reset, know the SHA you are on and the SHA you want to end on. A branch with no remote has `git log` as its only witness, and it must be read before the write.
16. **A return type narrower than the caller's question is a silent fallback.** Pass the sample, not the one field that was handy.
17. **Two procedural scales at an integer ratio are one scale.** Break the ratio or accept a repeat.
18. **`git add -A` is a write.** Stage by name. It stages what you decided to hold, not only what you decided to send.
19. **A modulus is a cycle, not a hash.** `(i * k) % n` produces a lattice. For a scatter, hash the index.
20. **A rounded object on a flat lit surface is a bright point.** Its top faces the light square-on; the surface beside it does not.
21. **A constant tuned against a fallback path is a guess about a map that does not render.** Ask which map binds, not which map exists.
22. **If a property of the rendered result is computed from two files, neither one validates it.** Record the derived number.
23. **Record provenance, not just scale.** A licence record that names the source is a measurement waiting to be looked up.
24. **Check the mesh has UVs before blaming the shader.** A primitive without UVs renders flat, and flat reads as a bad material.
25. **A copy with no link to its original is a fact with an expiry date.** Generate it, or audit it every build.
26. **A field whose meaning depends on which row you are reading is not a convention.** One meaning per field, or two fields.
27. **Check the mesh carries what the material consumes** — UVs, normals, colours — before touching the material.
28. **A convention fix does not fix a value.** Converting a wrong point to a correct format leaves it wrong. The audit that removed the ambiguous `y` checked every viewpoint's *height* and never its *position*, and the one viewpoint that made a capture degenerate was degenerate because of where it stood.

---

## The meta-lesson

Look at the split honestly:

- **Found by asking where a number came from:** 1, 2, 3, 4, 5, 6, 7, 9, 13, 14, 15, 17, 18, 19, 20, 22, 23, 24, 26, 27, 28, 29, 30.
- **Found by looking at a frame:** 8, 10, 11, 12, 16, 21.

The second list is shorter and it is the one that matters, because **not one of those five was findable by reading code.** A gloss map that reads backwards compiles. A detail normal doing the wrong thing is a valid texture. A canvas that premultiplies alpha is a texture that loads. A camera inside a wall renders a frame. An SSAO radius at the wrong scale is an effect that runs.

The first list all share one question: *where did this value come from, and can it tell me it wasn't measured?* The second list all share a different one: *does turning this off change the pixel, and by how much?*

**Every value in this document was plausible.** That is the whole failure mode. Plausibility is not a weak form of correctness; it is orthogonal to it, and it is the reason these survived review, tests and reports.

Two agents found their own bug in the first image they rendered tonight. Neither had found it in the code they had been reading for hours.
