# Library audit

360 ready assets, 40 with at least one gap.

| issue | count |
| --- | --- |
| lod | 26 |
| size | 12 |
| lod-floor | 3 |
| path | 2 |
| triangles | 2 |

| asset | issue | detail |
| --- | --- | --- |
| prop.generator.small | lod | no L1: floors at 3675 triangles, more than 1.5x the budget of 1200, so this mesh needs a different LOD strategy |
| env.rocks.sand_cluster | lod | no L2: floors at 1009 triangles, more than 1.5x the budget of 480, so this mesh needs a different LOD strategy |
| prop.crate.military_01 | lod | no L2: floors at 1536 triangles, more than 1.5x the budget of 480, so this mesh needs a different LOD strategy |
| prop.barrel.wooden_01 | lod | no L2: floors at 2012 triangles, more than 1.5x the budget of 480, so this mesh needs a different LOD strategy |
| prop.chest.wooden_01 | lod | no L2: floors at 1948 triangles, more than 1.5x the budget of 480, so this mesh needs a different LOD strategy |
| prop.ladder.wooden_01 | lod | no L2: floors at 1454 triangles, more than 1.5x the budget of 480, so this mesh needs a different LOD strategy |
| prop.lantern.metal_01 | lod-floor | no L2: the decimator floors at 688 triangles against a budget of 480 |
| prop.lantern.wooden_01 | lod | no L2: floors at 791 triangles, more than 1.5x the budget of 406, so this mesh needs a different LOD strategy |
| prop.vessel.vase_01 | lod | no L2: floors at 746 triangles, more than 1.5x the budget of 480, so this mesh needs a different LOD strategy |
| prop.board.chalkboard_01 | lod | no L2: floors at 768 triangles, more than 1.5x the budget of 474, so this mesh needs a different LOD strategy |
| prop.ladder.wooden_03 | lod | no L2: floors at 1730 triangles, more than 1.5x the budget of 480, so this mesh needs a different LOD strategy |
| env.temple.dendur | lod | no L2: floors at 1438 triangles, more than 1.5x the budget of 480, so this mesh needs a different LOD strategy |
| prop.statue.yuny_renenutet | lod | no L1: floors at 4591 triangles, more than 1.5x the budget of 1200, so this mesh needs a different LOD strategy |
| prop.stool.folding_01 | size | no measured size in the catalogue |
| prop.shoring.pier_01 | lod | no L2: floors at 1130 triangles, more than 1.5x the budget of 480, so this mesh needs a different LOD strategy |
| prop.bed.iron_01 | lod | no L2: floors at 852 triangles, more than 1.5x the budget of 480, so this mesh needs a different LOD strategy |
| prop.compass.brass_01 | lod | no L2: floors at 1042 triangles, more than 1.5x the budget of 480, so this mesh needs a different LOD strategy |
| prop.sarcophagus.harkhebit | lod | no L1: floors at 14934 triangles, more than 1.5x the budget of 1200, so this mesh needs a different LOD strategy |
| prop.relief.barley | lod | no L1: floors at 6496 triangles, more than 1.5x the budget of 1200, so this mesh needs a different LOD strategy |
| env.veg.bark_debris_01 | lod | no L1: floors at 2760 triangles, more than 1.5x the budget of 1200, so this mesh needs a different LOD strategy |
| env.veg.dead_tree_trunk_02 | lod-floor | no L2: the decimator floors at 600 triangles against a budget of 480 |
| env.veg.dry_branches_medium_01 | lod | no L1: floors at 2460 triangles, more than 1.5x the budget of 1200, so this mesh needs a different LOD strategy |
| prop.relief.false_door_hero | lod | no L1: floors at 18851 triangles, more than 1.5x the budget of 1200, so this mesh needs a different LOD strategy |
| env.rock.namaqualand_cliff_02 | lod | no L2: floors at 825 triangles, more than 1.5x the budget of 480, so this mesh needs a different LOD strategy |
| prop.relief.hiero_slab_hero | lod | no L1: floors at 2777 triangles, more than 1.5x the budget of 1200, so this mesh needs a different LOD strategy |
| prop.statue.tjairy_hathor | lod | no L1: floors at 8985 triangles, more than 1.5x the budget of 1200, so this mesh needs a different LOD strategy |
| prop.sarcophagus.aset_iri_khites | lod-floor | no L1: the decimator floors at 202 triangles against a budget of 1200 |
| env.terrain.plateau | size | no measured size in the catalogue |
| env.terrain.plateau | lod | 116000 triangles but no L1 variant and no measured floor |
| env.terrain.collider_fine | path | a env should be .glb, not assets/runtime/terrain/plateau_collider_2m.json |
| env.terrain.collider_fine | triangles | no triangle count on a ready mesh |
| env.terrain.collider_fine | size | no measured size in the catalogue |
| env.terrain.collider_coarse | path | a env should be .glb, not assets/runtime/terrain/plateau_collider_8m.json |
| env.terrain.collider_coarse | triangles | no triangle count on a ready mesh |
| env.terrain.collider_coarse | size | no measured size in the catalogue |
| env.scatter.pebble_01 | size | no measured size in the catalogue |
| env.scatter.pebble_02 | size | no measured size in the catalogue |
| env.scatter.pebble_03 | size | no measured size in the catalogue |
| env.scatter.pebble_04 | size | no measured size in the catalogue |
| env.scatter.shard_01 | size | no measured size in the catalogue |
| env.scatter.shard_02 | size | no measured size in the catalogue |
| env.scatter.twig_01 | size | no measured size in the catalogue |
| env.scatter.twig_02 | size | no measured size in the catalogue |
| prop.crate.military_02 | lod | 3995 triangles but no L2 variant and no measured floor |
| prop.sandbag.pile_scan | lod | no L2: floors at 2046 triangles, more than 1.5x the budget of 480, so this mesh needs a different LOD strategy |
