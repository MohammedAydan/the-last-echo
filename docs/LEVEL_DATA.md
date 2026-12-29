# LEVEL DATA — storage form, bake, runtime form

Design for invariant 3 in `ARCHITECTURE.md` §4: storage form separate from runtime
form, with a deterministic bake between them. This document is the shape, not the
implementation. Nothing here is written yet.

## The pipeline

```
levels/giza/GIZA_FIELD_BASE.level.json      storage form — hand-edited, versioned, mergeable
        │
        │  1. migrate   storage version → current version
        │  2. validate  schema + every reference resolves        (author time and build time)
        │  3. bake      defaults applied, references → indices, order fixed
        ▼
dist/data/levels/giza.bake.json              runtime form — generated, never hand-edited
        │
        │  4. load      parse, no validation, no defaulting, no schema
        ▼
ResolvedLevel                                what the runtime consumes
```

Steps 1 to 3 run at build time and in CI. Step 4 is the only one in the shipped
build, and it does the least work it can.

## What the storage form keeps

Unchanged from today: JSON, one file per level, `schemaVersion`, string ids, and
every field a designer typed. It stays mergeable and reviewable. The only change
here is that it stops being what the runtime parses.

## What the bake does

- **Applies defaults once.** `interactive: false`, `yaw: 0`, `scale: 1`, `pitch: 0`,
  `gainDb: 0` and the rest stop being absent-means-something and become values. The
  runtime then has one branch instead of two everywhere it reads a field.
- **Turns references into indices.** Each entity's `asset` becomes an index into the
  bake's asset table, which is the ordering the loader hands to the renderer.
- **Keeps the names.** The id strings stay in a table beside the indices, so a
  runtime error and a save file still speak `sandbag_37` and not `57`.
- **Fixes the order.** Entities sorted by id, structures by id, so the same storage
  form bakes to the same bytes every time.
- **Resolves and checks references.** A dangling `asset`, `interactionId`,
  `storyTrigger` or audio `event` is a build failure with the path in it, which is
  invariant 5 done properly: the shipped build never has to look.

## What the bake does not do

- It does not precompute gameplay. No support heights, no visibility, no collision
  hulls. Those are computed at runtime by the libraries that own them, and baking
  them would freeze a decision that belongs to a library.
- It does not validate. Validation is a separate step with its own exit code, so a
  bake never runs on data that failed it.
- It does not read the asset files. It reads the registry, which the asset pipeline
  already produces.

## Runtime form: JSON first, binary later, behind one interface

The Frostbite shape is flat and packed, and that is where this ends up. It should
not start there.

For this world the bake produces **normalized JSON**: arrays of primitives, defaults
applied, references as indices, fixed order. 119 entities load in microseconds, it
is debuggable, and a diff of two bakes is readable. A binary form (structure-of-arrays,
`Float32Array` positions, a string table) is a later change **behind the same loader
interface** — `loadBakedLevel(bytes) → ResolvedLevel` — so the game never learns which
one it got.

The reason to say this out loud: a binary format invented before a measurement is a
format we will have to migrate, and the whole point of this document is to stop
paying for format decisions twice.

## Determinism

Same storage form → byte-identical runtime form. That is a test, not an aspiration:
bake twice, compare bytes. Fixed key order, fixed sort, fixed number formatting, no
timestamps in the output. Without it, "deterministic bake" is a word.

## Migrations

`schemaVersion` exists today with no path behind it, which is worse than no field at
all: it looks handled.

The mechanism is a chain, applied before validation:

```
migrateStorage(raw) → { data, applied: [1] }
```

- One entry per version, `v1 → v2`, `v2 → v3`, each a pure function from one
  version's shape to the next. No entry may read the filesystem or the clock.
- Version 1 is registered as **current, no transform**. That is not a stub: it is the
  entry that makes `applied` empty and the data untouched, and a test asserts exactly
  that.
- **Decision: a version newer than the code is a hard failure**, with both versions in
  the message. Not a warning, not a best-effort parse. Silently loading a newer file
  is how a save corrupts a level, and it is the kind of leniency somebody will propose
  in six months because it unblocks a case. It is refused here so that argument starts
  from a written reason rather than from a gap.
- A version with no chain to current is a hard failure that names the missing step.

The first real migration is written the day the first format change lands. The
mechanism exists now so that day is a ten-line change and not an archaeology
project.

## Decisions this needs from you

1. **Normalized JSON as the runtime form first, binary behind the same interface
   later** — or straight to binary? I recommend JSON first, and the loader interface
   either way.
2. **Where the bake lives.** `tools/level-bake` as a build script, or a `@echo/scene`
   library that owns the storage-to-runtime transform and is called by the build. I
   recommend the library: the transform is the scene format's own logic, and a
   library is testable where a build script is not.
3. **Whether the baked output is committed.** I would not: it is derived, and the
   `lib fixtures` pattern already covers "generated, checked in CI" for the case
   where something needs it.

## Recorded, not done

- **Invariant 5, validated before load.** The shipped runtime calls `loadLevel` and
  re-validates on every load. That is half of what the invariant forbids, and it
  stays: a game that loads one level once pays a millisecond for a check that would
  otherwise be a crash on a player's machine. The rule is for build pipelines at
  scale, not for one defensive check at the door.
- **Invariant 6, merge granularity smaller than the file.** Deferred, and the reason
  is team size, not disagreement. One 36 KB file is a real problem when two people
  edit the same level in the same week. We are one agent and a handful of branches,
  and splitting the level into per-object files is a workflow change with a real cost
  and no current benefit. Revisit when two people edit the same level.
