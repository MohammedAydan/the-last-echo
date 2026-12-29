# @echo/validate

Authoring rules over this repository's data: scale, licence, material-on-surface,
duplicate ids, asset identity and entity transform.

## Why this package exists

A schema asks whether a field is present. A validator asks whether this value
will make the shadow disappear or the build fail. The difference is not
rhetorical, and this repository has both halves of the example:

- `prop.generator.small` declares a documented 2 kW set and measures 1.59x it on
  every axis. Every field is present, every schema is satisfied, and the camp
  reads as a doll's house next to the player.
- `prop.broom.wooden_01` pointed at a stool's GLB and shipped into a frame. It
  passed every field-presence check ever written about it: the path resolved,
  the file existed, the geometry parsed, the bounding box was sane. The only
  thing wrong was that the object was a stool.

That is the sentence to keep in mind: **a schema is happy with a number; only
measuring the file against a real dimension finds the prop that is 1.6x too
big.** Everything in this package exists to close that gap and to report what it
finds as an issue with a data path, so an author can change the data.

## What it does not do

- It does not validate against JSON Schema. `level-loader` owns that.
- It does not own the support rule: a prop resting on a surface belongs to
  `@echo/support`.
- It never mutates or fixes the data it reads. Every finding is an issue.

## Running it

```sh
pnpm --filter @echo/validate test
pnpm --filter @echo/validate typecheck
```

The package imports nothing from PlayCanvas and nothing from the other
packages: it parses the registry, the catalogue, the licence CSV and the levels
itself, so it can run on a bare checkout.

## The rules

| rule | what it asks |
|---|---|
| `asset-identity` | the model inside the GLB is the object the asset id names |
| `scale` | the GLB measures the real-world size an author declared, with a source |
| `licence` | every loadable asset has an approved record that permits a public repository |
| `material-on-surface` | a material covers only the surface classes it was authored for |
| `duplicate-ids` | an id identifies one thing, inside a level and in the registry |
| `transform` | an entity's scale keeps it in the world |

Each rule has a test that shows it failing on real bad data, or on the real data
doctored to reproduce the fault. A rule that has only ever been run against a
clean tree is decoration.

## Data it reads

- `assets/manifests/asset-registry.json`, `asset-catalog.json`
- `assets/licenses/ASSET_LICENSES.csv`
- `assets/manifests/real-dimensions.json` — declared real sizes, each with the
  source of the number
- `assets/manifests/material-surfaces.json` — surface classes, the classes each
  material may cover, and which material covers each surface
- `assets/manifests/identity-exceptions.json` — assets whose geometry
  deliberately disagrees with their id, each with a reason; an exception that
  stops being needed is reported
- `levels/*/*.level.json`
