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
