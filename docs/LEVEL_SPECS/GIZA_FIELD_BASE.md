# GIZA_FIELD_BASE — غبار فوق الهضبة

Chapter 1, 42 minutes (story bible section 6). Outdoor survey area, equipment
room, service passage, fictional rock void.

## Manifest

`levels/giza/GIZA_FIELD_BASE.level.json` — taken from the plan's example
(section 5.4) with one correction, recorded below.

| Field | Value |
|---|---|
| worldBounds | 800 × 700 × 120 m, centred on the origin |
| environmentProfile | giza_dry_dawn |
| lightingProfile | giza_dawn_low_cost |
| assetPack | common_desert, giza_field, field_equipment |
| spawn | (0, 1.8, 0), rotationY −135 |
| entities | generator_01 (prop.generator.small), recorder_case_01 (prop.recorder.case, interactive → inspect_recorder_case) |
| audioZones | wind_open, box 80×30×80, profile desert_open |
| storyTriggers | giza_arrival, first_echo_test |

## Correction to the plan's example

The example gives `spawn.rotationY: 90`. Under the runtime convention documented
in `docs/TECH_ARCHITECTURE.md` section 5 (Y-up, −Z forward, yaw clockwise around
+Y) yaw 90 faces −X, while both placed entities sit at +X/+Z. The example would
have started the player looking away from the camp. It is set to −135, which
faces the pair. The bounds, entity list and IDs are unchanged.

## Phase 0 rendering

Both entities render as 0.6 m stand-in boxes because their GLBs are `pending`.
Colour identifies the namespace. Placement, transforms, IDs and the interaction
reference are the real data and are what the scene builder consumes.

## What this level still needs

- Blockout geometry and collision for the survey area, equipment room and
  service passage.
- The recorder-case interaction result wired to a dialogue document.
- Audio zone profiles and ambience beds.
- Asset research for the generator and the custom recorder-case model.
