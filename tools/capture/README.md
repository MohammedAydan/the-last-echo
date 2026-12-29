# Capture probes

`shots.ts` drives the built runtime in a headless browser, takes frames, and
measures them. Every probe in it exists to answer one question with a number.

## Writing a probe: no named functions inside `page.evaluate`

The capture bundle is transformed on the way into the page, and that transform
wraps named inner functions in a helper called `__name` which does not exist in
the browser. A probe that declares one dies at the first frame with:

```
page.evaluate: ReferenceError: __name is not defined
```

This cost two full CI runs on the shadow work before it was obvious, because the
code looks correct in the editor and typechecks. Write the body flat, or walk
with an explicit stack:

```ts
// dies
const visit = (node: any): void => { /* ... */ visit(node.children); };

// works
const stack: any[] = [entity];
while (stack.length > 0) {
  const node = stack.pop();
  /* ... */
  for (const child of node.children ?? []) stack.push(child);
}
```

## Measuring a shadow, or anything whose absence is the result

Two traps, both hit for real:

- **Hiding the caster does not measure its shadow.** Hiding `structure:tent_a`
  removes the tent, so the frame changes because the object is gone. Turn
  `castShadow` off on the caster's mesh instances and leave the object in the
  scene; then the only thing that can change the frame is the shadow.
- **A probe that proves nothing must fail.** If the caster had no mesh instance
  with `castShadow` true, turning casting off changes nothing and a clean zero
  reads as "there is no shadow" when it means "nothing was casting". Count what
  you flipped and throw a distinct error when the count is zero.

## A threshold is a claim about what counts as an effect

`delta > 3` levels decided, silently, that a global 2.4-level shift in the frame
mean was not an effect and that its edge pixels were. Twenty-eight thousand
pixels crossed that threshold and were reported as a shadow patch.

Before trusting a pixel count, render the same frame twice with nothing changed
and measure the noise floor. Decide the threshold against that number, and write
the number beside the threshold so the next person knows what it was chosen
against.

## "The write landed" is not "the write isolated the effect"

The frustum probe read `shadowCamera.farClip` back after writing it, got the new
value, and rendered five frames identical to three decimals. That is airtight
evidence that the write reached the object. It is not evidence that changing
`farClip` changes the shadow, and it was reported as though it were.

Two separate claims, tested separately: one probe that the write lands, and
another that the thing you varied is the thing that moved the picture.

## A measurement that cannot convert its own units must fail

The scale in the top-down probe came from `CameraComponent.worldToScreen`, which
writes into and returns the vector it is handed. Two projections compared through
that path returned the same value twice, so the difference was zero, so
`pxPerMetre` was zero, so every area in the report was zero by arithmetic while
the pixel counts were real.

A number that comes out zero because the instrument could not measure is not a
finding. Assert the plausible range and throw. A silent zero is the same defect
as a `supportHeight` that returns 0, a `createGround` that returns `height: 0`
for a cut with no floor, and a `surfaceAt` that defaults to "sand": a plausible
value standing where the truth is unknown.

## A job that cannot reach its last step reports a cancellation

`timeout-minutes: 20` on a job with eighteen steps that needs thirty kills the
job at twenty minutes, and GitHub reports it as `cancelled`, not as a timeout.
Two runs died that way with the probe still pending, and both were read as
"something cancelled it" until the timestamps were subtracted.

If a step is last in a long chain, it is the step that will never run. Give a
single question its own workflow.

## A check that runs only on main is a check nobody sees

The capture checks are gated `if: github.ref == 'refs/heads/main'`, because they
do not behave on a shared runner and PRs keep the checks that do work. The
consequence is not that they are slow: it is that **a pull request can be fully
green and turn main red the moment it merges**, and nothing says so until the
next main run. `bed-offset-check` failed on every main run from 17:28 to 22:16
because a level's ambience profile was renamed in a merge and the check kept
asking for the old name; every PR in that window was green.

A check that only main can run needs a way to be seen before it gates main —
a nightly against a known head, or a dispatchable run on the branch — or it is
a check that reports on the past.

The family this belongs to, from the same night: `set -eu` without `pipefail`
took `tee`'s exit code, so a probe that threw reported success with a 481-byte
artifact; a `find` returned a node and the count that followed counted
collections rather than objects; and a pixel counter counted a global 2.4-level
shift as a shadow patch. **In each case the instrument reported a result it
could not have produced.**
