# Credits — THE LAST ECHO

Third-party work that requires credit, and where it is used. Assets under CC0
need no credit; they are listed in `assets/licenses/ASSET_LICENSES.csv` with
their source and creator for provenance.

The game must show this file's CC BY entries in its credits screen before
release. Until that screen exists, this file is the record the licence asks for.

## Audio — CC BY 3.0

### Mining Pick

- Author: spookymodem
- Source: https://opengameart.org/content/mining-pick
- Licence: CC BY 3.0 — https://creativecommons.org/licenses/by/3.0/
- Used in: `audio.sfx.pick.stone_ccby_v1`, `audio.sfx.pick.stone_ccby_v2`
  (event `audio.foley.pick.stone`)
- Changes: two hits cut from the 4.2 s source, trimmed, converted to mono
  32 kHz, peak normalised.

### Cloth swing sounds

- Author: Vinrax (https://opengameart.org/users/vinrax)
- Source: https://opengameart.org/content/cloth-swing-sounds
- Licence: CC BY 3.0 — https://creativecommons.org/licenses/by/3.0/
- Used in: `audio.sfx.canvas.rustle_ccby_v1`, `audio.sfx.canvas.rustle_ccby_v2`,
  `audio.sfx.canvas.rustle_ccby_v3` (event `audio.foley.canvas`), and
  `audio.sfx.tent.flap_open_ccby`, `audio.sfx.tent.flap_close_ccby`
  (events `audio.foley.tent.flap_open`, `audio.foley.tent.flap_close`)
- Changes: three takes cut, trimmed, mono 32 kHz, peak normalised.

### Wind (desert bed)

- Author: Jonathan Shaw (InspectorJ) / AntumDeluge
- Source: https://opengameart.org/content/wind-loop (original: https://freesound.org/people/InspectorJ/sounds/376415/)
- Licence: CC BY 3.0 — https://creativecommons.org/licenses/by/3.0/
- Used in: `audio.ambience.wind_desert_ccby` (event `audio.ambience.wind_open`)
- Changes: loop edit, mono 32 kHz, level-matched to -26 dBFS RMS.

### Fire Loop

- Author: qubodup
- Source: https://opengameart.org/content/fire-loop
- Licence: CC BY 3.0 — https://creativecommons.org/licenses/by/3.0/
- Used in: `audio.ambience.fire_close_ccby` (event `audio.ambience.fire_camp`)
- Changes: trimmed to a loop, mono 32 kHz, level-matched.

### Ambient Bird, Cricket and Frog (Yo Frankie!)

- Author: Blender Foundation / Lamoot
- Source: https://opengameart.org/content/ambient-bird-cricket-and-frog
- Licence: CC BY 3.0 — https://creativecommons.org/licenses/by/3.0/
- Used in: `audio.ambience.bird_dawn_ccby_v1`, `audio.ambience.bird_dawn_ccby_v2`
  (event `audio.ambience.birds_dawn`)
- Changes: two one-shots cut, mono 32 kHz.

## Audio — CC BY 4.0

### Desert Sanctuary

- Author: Tausdei
- Source: https://opengameart.org/content/desert-sanctuary
- Licence: CC BY 3.0 — https://creativecommons.org/licenses/by/3.0/
- Used in: `audio.music.desert_sanctuary_ccby` (event `audio.music.desert_sanctuary`)
- Changes: encoded to Ogg Vorbis q5, level-matched to -18 dBFS RMS.

### Night In The Desert

- Author: Tausdei
- Source: https://opengameart.org/content/night-in-the-desert
- Licence: CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/
- Used in: `audio.music.night_in_the_desert_ccby` (event `audio.music.night_in_the_desert`)
- Changes: encoded to Ogg Vorbis q5, level-matched.



# Credits and licensing

The code in this repository is MIT licensed. The assets in it are not: each one
keeps the licence it was published under, recorded per file in
`assets/licenses/ASSET_LICENSES.csv` with its source URL, licence, and the date
the licence was checked.

Most of the library is CC0 and needs no attribution. Everything that is not CC0
is listed here, because a licence that asks for credit is only satisfied when
the credit is actually present.

## CC BY-SA 4.0 — assets in `assets/third-party/cc-by-sa/`

These are share-alike: the models themselves stay under CC BY-SA 4.0, and if
this repository ever stops being public they have to leave it. Each folder holds
the delivered file, the licence text and its attribution line.

- **Statue of Khonsu** by OmarElAtabany, CC BY-SA 4.0, via Wikimedia Commons: https://commons.wikimedia.org/wiki/File:Statue_of_Khonsu,_3D_photogrammetry_scan_(STL).stl
- **Statue of Ra-Horakhty** by OmarElAtabany, CC BY-SA 4.0, via Wikimedia Commons: https://commons.wikimedia.org/wiki/File:Statue_of_Ra-Horakhty,_3D_photogrammetry_scan_(STL).stl
- **Statue of Hapi the Scribe** by OmarElAtabany, CC BY-SA 4.0, via Wikimedia Commons: https://commons.wikimedia.org/wiki/File:Statue_of_Hapi_the_Scribe,_3D_photogrammetry_scan_(STL).stl
- **Statue of King Thutmose III** by OmarElAtabany, CC BY-SA 4.0, via Wikimedia Commons: https://commons.wikimedia.org/wiki/File:Statue_of_King_Thutmose_III,_3D_photogrammetry_scan_(STL).stl
- **Statue of Pen-Menkh, Governor of Dendara** by OmarElAtabany, CC BY-SA 4.0, via Wikimedia Commons: https://commons.wikimedia.org/wiki/File:Statue_of_Pen-Menkh_the_Governor_of_Dendara,_3D_photogrammetry_scan_(STL).stl
- **Statue of Amun-Ra, King of the Gods** by OmarElAtabany, CC BY-SA 4.0, via Wikimedia Commons: https://commons.wikimedia.org/wiki/File:Statue_of_Amun-Ra_King_of_the_Gods,_3D_photogrammetry_scan_(STL).stl

Changes made to all six for this project: STL converted to glTF, decimated to
8,000 triangles, box-projected UVs at a 2 m tile, and given the library's
limestone material.

## CC BY 4.0 — assets in `assets/third-party/cc-by/`

- **Colossal sculpture of Ramesses II (relief)** by Dejp3, CC BY 4.0, via Wikimedia Commons: https://commons.wikimedia.org/wiki/File:Colossal_sculpture_of_Ramesses_II.stl

Changes: STL converted to glTF, decimated to 8,000 triangles, box-projected UVs
at a 2 m tile, library limestone material.

## Terrain

Giza plateau terrain: United States 3DEP (formerly NED) and global GMTED2010 and
SRTM terrain data courtesy of the U.S. Geological Survey.



## Audio — CC BY 3.0 (field recordings)

### walking the parabolic dune on a beach

- Author: david m
- Source: https://archive.org/details/aporee_46968_53355 (radio aporee)
- Licence: CC BY 3.0 — https://creativecommons.org/licenses/by/3.0/
- Used in: `audio.footstep.sand_walk_ccby_v1`, `audio.footstep.sand_walk_ccby_v2`,
  `audio.footstep.sand_walk_ccby_v3`, `audio.footstep.sand_run_ccby_v1`,
  `audio.footstep.sand_run_ccby_v2`, `audio.footstep.sand_run_ccby_v3`,
  `audio.footstep.sand_stop_ccby` (event `audio.step.sand`)
- Changes: individual footsteps cut from the walk, mono 32 kHz, peak normalised.

### Walking on pebbles

- Author: Vincent Duseigne
- Source: https://archive.org/details/aporee_38574_44087 (radio aporee)
- Licence: CC BY 3.0 — https://creativecommons.org/licenses/by/3.0/
- Used in: `audio.footstep.gravel_ccby_v1`, `audio.footstep.gravel_ccby_v2`,
  `audio.footstep.gravel_ccby_v3` (event `audio.step.gravel`)
- Changes: three steps cut, mono 32 kHz, peak normalised.

### Walking on sand

- Author: Richard Bentley
- Source: https://archive.org/details/aporee_37542_42986 (radio aporee, Gronant Beach)
- Licence: Public Domain Mark 1.0 — https://creativecommons.org/publicdomain/mark/1.0/
- Used in: `audio.surface.sand_walk_pd` (event `audio.surface.sand_walk`)
- Changes: 20 strides folded into a 10.40 s loop, high-passed, mono 48 kHz.

### Walking on stone

- Author: maciej janasik
- Source: https://archive.org/details/aporee_30477_35071 (radio aporee, Acropolis gate)
- Licence: CC BY 3.0 — https://creativecommons.org/licenses/by/3.0/
- Used in: `audio.surface.stone_walk_ccby` (event `audio.surface.stone_walk`) and
  `audio.step.stone_stop_ccby` (event `audio.step.stone_stop`)
- Changes: 20 strides folded into an 8.80 s loop; one 0.42 s stop accent cut from the same walk.

### Pebbles, and the stop that ends them

- Author: Vincent Duseigne
- Source: https://archive.org/details/aporee_38574_44087 (radio aporee, Penly)
- Licence: CC BY 3.0 — https://creativecommons.org/licenses/by/3.0/
- Used in: `audio.step.gravel_stop_ccby` (event `audio.step.gravel_stop`)
- Changes: one 0.42 s footfall cut 25 ms before the transient.
