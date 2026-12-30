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

## Naming the draw that owns a pixel

`pnpm shots -- --pixels "812,540;430,610"` prints, for each listed screen point,
the mesh instances whose projected world AABB contains it, nearest first:
entity name, material name, mesh name, distance. It runs no extra frame and
changes nothing in the picture, so it is cheap enough to leave on.

This exists because a pixel's owner cannot be read from its colour. A bright
mark on the sand can be a specular highlight on a metalness-1 surface, a
fallback material, a decal with no business writing there, or an additive draw,
and all four produce the same luminance. Nine exclusion sweeps on the white
dashes failed to separate them; a shortlist of names does it in one call.

The answer is a shortlist, not an identification: a large draw (the ground
itself, the sky dome) covers almost any pixel, so read it from the near end and
ignore the boxes that span the whole frame. When two candidates are equally
close, that is the moment for a draw-id pass - swap each material for a flat
colour encoding its index, screenshot once, decode the pixel - which names the
exact draw rather than the candidates.
