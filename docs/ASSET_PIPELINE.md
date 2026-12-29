# Asset pipeline

Every runtime asset follows the same path (plan section 4.4):

```
search → licence review → download → inspect → glTF validate → optimise →
preview → load in runtime → QA + licence approval → build
```

## 1. Registry first

An asset exists only when it has an entry in `assets/manifests/asset-registry.json`:

```json
{
  "assetId": "prop.generator.small",
  "kind": "prop",
  "status": "pending",
  "runtimePath": "assets/runtime/props/generator_small.glb",
  "licenseRecordId": "pending-review"
}
```

- `assetId` follows `namespace.segment.segment` with namespace `prop | env |
  char | mat | audio | ui | vfx | anim`.
- `runtimePath` must sit under `assets/runtime/`; the resolver rejects traversal,
  absolute paths and backslashes.
- `status` is `pending` until the licence row is approved and the file exists.
  Release builds resolve with `requireReady`, so a pending asset fails the boot.
- `licenseRecordId` is the `asset_id` of a row in
  `assets/licenses/ASSET_LICENSES.csv`, or `project-original` for assets made in
  this repository.

## 2. Licence record

The CSV columns are fixed by the plan:

```
asset_id,filename,asset_type,source_name,source_url,creator,license_name,
license_url,download_date,proof_file,modifications,attribution_text,
commercial_ok,redistribution_notes,reviewer,status
```

`pnpm validate:licenses` fails when a `ready` third-party asset has no approved
row, when a row points at nothing in the registry, or when a `ready` entry has no
file on disk. CC0 is preferred; NC, ND, Editorial and unknown licences do not
enter a commercial build without legal review.

## 3. Validation and optimisation

```bash
pnpm validate:gltf                       # every GLB under assets/runtime
npx gltf-transform inspect <file>.glb
npx gltf-transform optimize <in>.glb <out>.glb
npx gltf-transform meshopt <in>.glb <out>.glb --level medium
npx gltf-transform resize <in>.glb <out>.glb --width 1024 --height 1024
```

Do not apply every compression option to every asset. Meshopt, Draco and
KTX2/Basis differ in decode cost and device support; the result is checked
visually and by load time on the target GPU before it is accepted.

## 3a. KTX2/Basis and meshopt: the decoder ships, the wasm does not

**Corrected.** An earlier note here said the runtime cannot decode KTX2/Basis. That
was wrong, and it was written from a load failure nobody diagnosed.

PlayCanvas 2.25.0 has the decoder. Verified against the engine actually installed
in this repo (`node_modules/.pnpm/playcanvas@2.25.0`):

- `basisInitialize` is exported (`build/playcanvas.d.ts:91205`), with
  `glueUrl`, `wasmUrl`, `fallbackUrl`, `lazyInit`, `numWorkers`, `rgbPriority`,
  `rgbaPriority`, `maxRetries`.
- `KTX2File` is in the build, so KTX2 parsing is present.
- `meshoptInitialize` and `dracoInitialize` are exported the same way.
- **No Basis or meshopt wasm ships in the npm package**: nothing matching
  `*basis*` exists under the package directory.

So a `.ktx2` (or meshopt-compressed) load fails for one reason: the transcoder was
never initialised. The fix is to ship the wasm next to the engine and call
`basisInitialize` before the first asset load - `basis/` from the engine's
`examples/assets/wasm` at the installed tag. Until that is wired, the importer
strips KTX2 maps and substitutes a project material, which is why
`tools/assets/scripts/import-sack-scan.mjs` loses a capture's own albedo.

The real Phase 1 item is therefore **ship the wasm and call the initialiser**, not
"convert KTX2 at import time". Converting at import throws away the reason the
format exists: the transcoded texture is smaller on disk and in VRAM.

## 4. The probe asset

`assets/runtime/test/prop_pipeline_probe.glb` is generated, not downloaded:

```bash
pnpm generate:probe
```

A 12-triangle cube written byte by byte in
`tools/assets/src/generate-probe-glb.ts`. It exists so the pipeline has one real
asset that passes the Khronos validator with zero errors and is registered as
`ready`, which keeps the registry, the resolver and the CI asset check honest
before any licensed content arrives.

## Sky assets and image-based lighting

A sky is a registry asset like any other: `kind: "sky"`, `runtimePath` ending in
`.hdr`, one licence row. It is an equirectangular Radiance file, which the
runtime reads as RGBE and turns into a skybox cubemap plus a prefiltered
lighting atlas (`EnvLighting` in PlayCanvas 2.25).

`.exr` is not supported by the engine version we pin: there is no EXR parser in
PlayCanvas 2.25. An asset pipeline that can only emit EXR must convert to `.hdr`
before the sky can load at all.

A level points at a sky through its optional `environment` block:

```json
"environment": {
  "skyAsset": "sky.dawn.desert_01",
  "skyIntensity": 1,
  "fallback": "procedural"
}
```

- `skyAsset` is a registry id, or `null` for no sky texture. It has to resolve,
  and it has to be a `sky`: the loader rejects a boulder used as a sky.
- `skyIntensity` multiplies the environment's contribution (0 to 4, default 1).
- `fallback` is `procedural` (the generated gradient dome) or `flat` (clear to
  the horizon colour) when there is no usable sky texture.
- The whole block is optional, so every manifest written before HDR skies still
  loads and keeps the procedural sky.

## A copied number belongs to the surface, not to the source

Every material in this project is a scan or a generated set adopted onto a mesh,
and the adoption is where the surface is decided. Two failures cost a night each
and they are the same failure in opposite directions: a number came along with
the map, and nobody asked whether it still described the surface it landed on.

**Copied without its companions.** PlayCanvas's glTF loader stores a
metallic-roughness texture's green channel as roughness and flips it with
`glossInvert` on the material it builds. A copy that takes the map and the
channel and leaves the flag reads a texel authored at 0.85 roughness as 0.85
gloss: rough grain goes shiny, polished wear goes matte. That is the signature of
a plastic surface, and it was on every adopted prop in the library. The same
family: a map copied without its channel selector reads the wrong byte, which is
worse than no map, because it looks like data.

**Copied with a companion that should have been recomputed.** The tiling is a
property of the mesh's UV units, not of the material it was cloned from. A clone
carries `normalDetailMapTiling` with it, so a mesh whose UVs are in metres
divided by 0.8 gets a detail grain at a size that looks plausible and is wrong -
which is the failure mode that survives review, because nothing renders broken.

The rule that prevents both: **when a map is adopted, copy the companions that
describe the map (inversion, channel, UV set) and recompute the ones that
describe the surface (tiling, scale, trim) from the mesh it is landing on.**

The trim is the same rule applied to brightness. An albedo trim tuned against a
target rendered luminance is a per-surface exposure: it makes one surface right
in the frame it was judged in and guarantees it contradicts every other surface
in the same frame. The pit wall reached an effective albedo of 0.93 - chalk -
standing on sand at 0.21, because the wall's trim was chosen to hit a rendered
value of 190 and the sand's to hit 173. Trims are now derived from one anchor
(`SAND_ALBEDO`) and each surface's real albedo relative to dry sand, so the
family cannot disagree about how bright the desert is, and the absolute level is
one exposure decision made once for the scene.

Measured numbers live beside the rule, in `SCAN_LUMINANCE`: the mean linear
luminance of each library scan's albedo. A trim derived from a stale luminance
is a new exposure bug wearing the old one's clothes, so a replaced scan is
re-measured, not assumed.
