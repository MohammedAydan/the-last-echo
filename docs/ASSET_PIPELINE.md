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

## 3a. KTX2/Basis is not decoded at runtime (Phase 1 item)

The runtime cannot decode KTX2/Basis textures. That is why
`tools/assets/scripts/import-sack-scan.mjs` strips a scan's KTX2 maps and hangs
the project hessian on it instead: the capture's own albedo is lost, and with it
the surface detail the scan was worth.

Sketchfab exports KTX2 by default, so this is not one asset's problem. Phase 1
fix, cheapest first: convert KTX2 to PNG/WebP **at import time**, in the asset
pipeline, never at runtime. Nothing ships to the player and the runtime keeps
its current decoder surface. `finalize-scan.mjs` already keeps a scan's own base
colour (capped at 512), so the general import path is sound; only the KTX2 case
substitutes a material.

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
