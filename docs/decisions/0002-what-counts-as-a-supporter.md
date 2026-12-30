# 0002 — What counts as a supporter, and why a 4 cm board is not one

- Status: proposed
- Date: 2026-12-30
- Affects: `tests/unit/prop-placement.test.ts` rule 3, every dressing pass that
  puts a tool, bucket or jug on or near a plank.

## The question

Rule 3 says a stacked prop's centroid has to sit over the props holding it up.
A prop counts as a supporter when its top is level with the upper prop's base,
within a band of 5 cm below it (`SUPPORT_BAND`), and the two footprints overlap.

That band exists for a real reason: sandbags are authored 0.13 to 0.16 m tall, so
in a staggered course the bag below stands 3 cm proud of its neighbour and the
bag above sinks 3 cm into the gap between them. Without the band the rule fails
all 87 course bags, and a rule that fails the whole revetment is a rule that gets
switched off within a week.

The same band makes a **4 cm plank** a supporter of everything at ground level
that overlaps it. A mallet dropped beside a board is read as "stacked 4 cm into
the plank and not centred over it", and the rule fires. That is what happened on
the litter pass: `tool_trowel_03` was reported as standing off `plank_run_04`
when it was lying on the sand next to it.

## Why this matters beyond one prop

Dressing a working site means exactly this arrangement: boards on the ground,
tools and buckets on and beside them. If the rule reads decking as a pedestal,
every future pass pays for it in rework, or worse, in props nudged away from
boards to keep a test green, which is the tail wagging the site.

## The two readings

1. **The rule is too loose.** "Level with the upper prop's base" is meant to
   describe a *support* relationship: one object carrying another's weight. A
   board lying flat carries nothing that is not on top of it, and a prop sunk
   into a 4 cm board by 4 cm is not sunk into anything at all.
2. **The rule is right, and props must genuinely sit on the board.** Then a
   mallet beside a plank is misplaced data and the pass should move it.

The second reading is false for the level we are dressing. A mallet resting on
sand beside a board is correct, and it is the arrangement the references show.

## Proposal

A prop can only hold another up if it is tall enough for the band to mean
something. Concretely: a supporter must be at least `SUPPORT_BAND` tall
(0.05 m) before the band's lower half applies to it. Above that height the rule
is unchanged, so every sandbag course still passes on exactly the arithmetic it
passes on today; below it, a prop must be authored at or above the supporter's
top to count as stacked, which is the honest description of a tool on a board.

```
const tallEnoughForTheBand = lowerTop - lower.position[1] >= SUPPORT_BAND;
if (gap < 0 && !tallEnoughForTheBand) return false;
```

Nothing about the 87 course bags changes: they are 0.13 m or taller.

## What it does not fix

The pit-lip conflict found the same night is separate and stays separate: props
placed within the revetment's collider chain split it into two walls, and that is
about collision, not about support. The answer there is to keep dressing off the
revetment line, not to loosen a rule.

## Evidence

- `tests/unit/prop-placement.test.ts`, rule 3 and the counts in its header.
- The litter pass of 2026-12-30: two rule-3 reports, both a tool lying beside a
  4 cm board, both cleared by moving the tool and not by fixing the rule. That is
  the workaround this decision exists to stop repeating.
