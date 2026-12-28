# GIZA_FIELD_BASE — غبار فوق الهضبة

Chapter 1, 42 minutes (story bible section 6). Outdoor survey area, equipment
room, service passage, fictional rock void.

## Manifest

`levels/giza/GIZA_FIELD_BASE.level.json` — taken from the plan's example
(section 5.4) with the corrections recorded below.

| Field | Value |
|---|---|
| worldBounds | 800 × 700 × 120 m, centred on the origin |
| environmentProfile | giza_dry_dawn |
| lightingProfile | giza_dawn_low_cost |
| assetPack | common_desert, giza_field, field_equipment |
| spawn | (−2.5, 1.8, −7), rotationY 180 |
| entities | 9 placed props (generator, recorder case, boulder, three rock clusters, three dead trunks) |
| structures | 28 (the cut, its shoring, the camp) |
| audioZones | wind_open, camp_mess, dig_trench_air |
| audioEmitters | generator_hum, camp_air, wind_over_cut, trench_mouth |
| storyTriggers | giza_arrival, first_echo_test |

## Corrections to the plan's example

- `spawn.rotationY` was `90`, which under the runtime convention (Y-up, −Z
  forward, yaw clockwise around +Y) faces away from the site. The spawn now
  stands south-west of the cut at (−2.5, 1.8, −7) facing +Z, which puts the dig
  and the camp in one frame.
- The example places two entities; the level now places nine props and builds
  the site around them.

## The site

The level is a working survey camp on the plateau, not a flat plane with props.

- **The cut.** A stepped excavation 18 × 12 m, 2.8 m deep, with a mudbrick
  revetment on its north face and a 11 m trench running west from it. The
  plateau floor is generated with real holes for both, so the cut is a hole in
  the ground rather than a box on top of it.
- **Working structures.** A timber scaffold with a hoist and hanging bucket over
  the north rim, two ladders, a rope barrier along the near edge, a survey stake
  grid with flags, a site sign, and a spoil heap at the south-east.
- **The camp.** Two ridge tents, a canopy over the mess table, a survey table
  with papers and an instrument case, crates, two tripod work lamps (one lit,
  with a real point light) and the generator.

`structures` is a manifest list of `{id, kind, position, size, yaw?, variant?}`.
The runtime builds each kind in `packages/game-runtime/src/visuals/structures.ts`;
the schema and the loader reject an unknown kind, a duplicate id, a structure
outside the play area and a non-positive size. Tests:
`tests/unit/level-structures.test.ts`.

## Rendering

- Procedural materials with generated colour and normal maps: sand, excavated
  sand, mudbrick, limestone, timber, canvas, tarp, steel, hemp, painted accent.
  No third-party textures, so no licence rows for the site itself.
- One shadow-casting sun at 22°, a cool sky fill and a warm ambient. Filmic tone
  mapping on the camera.
- A dawn sky dome whose horizon stop is the fog colour, exponential haze, and
  unlit dunes tinted just under the horizon so the ground and sky meet in a
  gradient rather than a band.

## What this level still needs

- Shadows are configured and the shadow map renders, but no cast shadow appears
  on any receiver in the software-rendered captures. Open.
- The generator and the recorder case are still stand-in volumes: both assets
  are `pending` in the registry.
- No interaction result is wired to a dialogue document for the recorder case.
- Nothing has been measured on the GTX 1650; every capture here is SwiftShader.
