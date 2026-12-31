# KTX2 fixture

`etc1s-2.ktx2` is one texture lifted out of this project's own compressed asset
`assets/runtime/test/sandbag_intact.glb` (the `etc1s-2` image, a 1024x1024
roughness map, ETC1S + 11 mip levels, 118,078 bytes). It is not a third-party
download: it is the bytes the runtime is meant to decode, which is why the check
uses it instead of a synthetic file.

It exists because nothing in the tree was a KTX2 and the transcoder check needs
one. Extracted, not re-encoded, so the payload is exactly what the asset
pipeline produced.

Provenance: `sandbag_intact.glb`, registered in `assets/manifests/asset-registry.json`
with its own licence record; this file is a test fixture and is not shipped.
