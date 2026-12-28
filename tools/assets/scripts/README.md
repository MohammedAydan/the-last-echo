# Wall preview scripts

Two one-off scripts used to check the dig-wall materials on real geometry instead
of a floating quad (a flat 1 m quad renders black in the props sheet because the
material is metalness-workflow and needs an environment).

    node tools/assets/scripts/boxprev.mjs assets/runtime/materials/<mat>.glb assets/runtime/test/wall.glb 4 1.6
    node tools/assets/scripts/wallmesh.mjs assets/runtime/materials/<mat>.glb \
      assets/source/polyhaven_tex_<slug>/<slug>_Displacement_1k.jpg \
      assets/runtime/test/wallgeo.glb 4 1.6 2 96 40 0.05

`wallmesh.mjs` subdivides a 4 x 1.6 m plane, displaces the vertices by the
material's height map, and keeps the material's textures. That is the only way
the current engine can show relief on a wall: the standard material has no
displacement and no parallax, so a flat quad can never read as cut earth.

## Getting a scan out of Sketchfab

A Sketchfab download needs the account's session cookie, so a plain `curl` on the
archive URL returns 401 and there is no download directory to copy from. Two
steps do it:

1. In a browser signed in to Sketchfab, fetch the model's download endpoint from
   the model page itself, so the cookie comes along, and read the signed URL out
   of the JSON it returns:

   ```js
   const r = await fetch("/i/models/<uid>/download", { credentials: "include" });
   const j = await r.json();   // j.latest.glb[*].url
   ```

   That answers with `/i/archives/latest?archiveType=glb&model=<uid>&textureMaxResolution=1024`
   style links; fetching one of those returns `{ url, size }` where `url` is a
   signed S3 link.

2. `curl` that S3 URL anywhere. It carries its own signature, so no cookie is
   needed: `curl -o out.glb "$url"`.

`textureMaxResolution=1024` gives the ~1 MB GLB rather than the 15 MB 4k one.

A photogrammetry scan carries its detail in the baked albedo, not in the
geometry. Swapping its material for a flat tiling material removes the baked
occlusion and the object stops reading: check a scan with its own texture before
judging it.

## Scan normals: drop them

A photogrammetry scan ships per-vertex normals that disagree from triangle to
triangle, because every vertex was estimated from a different set of photos.
On a decimated mesh those disagreements turn into a light/dark patchwork: one
triangle lit, its neighbour dark, no relation to the shape. It looks like a
broken texture and it is not one.

`process-scan.mjs` therefore strips the normal attribute from every primitive.
The surface then takes its normals from the material's normal map (or from the
mesh's own face normals when the material has none), which is smooth and
consistent. Do not put the scan's normals back to "keep detail" - the detail
that survives decimation is in the albedo, not in the normals.

The same pass replaces the scan's fragmented UV atlas with a planar or
cylindrical projection (`canvas-uv.mjs`, `finalize-scan.mjs`): a decimated scan
keeps only a scatter of the atlas islands, so the original UVs sample the wrong
part of the texture.

## The prop sheet needs `size == tile`

`tools/capture/src/prop-sheet.ts` loads a candidate GLB and frames it. A
candidate built with a UV repeat other than 1 (patch size different from the
tile it shows) fails to load and the capture comes back as an empty ground
plane, which reads exactly like a missing texture. Build the patch with
`size === tile` and set the real tiling in the level.
