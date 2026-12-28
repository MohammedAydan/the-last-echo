# USGS_TERRAIN_FAR_GROUND

- **Asset**: `env.terrain.plateau` (three LOD rings) and its two height fields.
- **Source**: AWS Open Data, Terrain Tiles (`s3://elevation-tiles-prod`, Mapzen joerd),
  read as terrarium-encoded PNG tiles at zoom 15 around 29.9792 N, 31.1342 E.
- **Dataset page**: https://registry.opendata.aws/terrain-tiles/
- **Attribution terms**: https://github.com/tilezen/joerd/blob/master/docs/attribution.md
- **Underlying data for Egypt**: SRTM (NASA/NGA, distributed by USGS) and GMTED2010 (USGS).
  Both are public domain: 3DEP products "are in the public domain and may be used without
  restriction"; SRTM carries "NO COPYRIGHT CLAIMED UNDER TITLE 17 U.S.C."; GMTED2010 states
  "No restrictions, All GMTED2010 data products are publically available."
- **Attribution text used**: "United States 3DEP (formerly NED) and global GMTED2010 and SRTM
  terrain data courtesy of the U.S. Geological Survey."
- **Modifications** (GMTED2010 requires these to be described): resampled to a 249 x 249 grid
  over 4 km, scaled to the game's relief budget, then bedding terraces on slopes, ridged dunes
  aligned to the wind and drainage washes from flow accumulation layered on top; retopologised
  into three LOD rings; an 800 x 120 m hole cut for the plateau; 15 m skirts on open edges.
- **No endorsement**: the modified terrain is not reviewed, endorsed or approved by the USGS.
- **Checked**: 2026-12-28 against the attribution page above.
