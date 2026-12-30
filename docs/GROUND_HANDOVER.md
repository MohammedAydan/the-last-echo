# What the plateau carries, either side of the ripple fade

The ripple fade (`3adf381`) moves the drawn ripple's outer edge from 37.9 m in
to about 9.6 to 12.5 m: past that distance the ground carries no ripple
geometry at all. The far-sand set sampled on the plateau is what fills the band
that fade empties, so its handover distance is set by the fade's numbers, not by
a round figure.

## The handover

| distance | what the ground carries |
| --- | --- |
| 0 to 8 m | drawn ripple geometry at 10 cm, the 1.2 m scan, the 0.324 m detail normal |
| 8 to 13 m | all three, plus the far set at 12 m fading in: overlap, not a seam |
| 13 to ~40 m | the far set at 12 m and at 44 m, the 1.2 m scan (minified), no drawn ripple |
| beyond 40 m | the far set at 12 m and 44 m, and the far ground's own 12 m tile past the plateau edge |

The blend starts at 8 m and finishes at 13 m rather than switching at 12,
because the fade itself runs from 9.6 to 12.5: a handover inside that window
would leave a band where the ripple has gone and the mid layer has not arrived,
which reads as dead ground, and the fade would have traded a visible repeating
ripple for something worse.

## Why the second sample is 44 m and not 36

The far set is a 12 m tile. Sampling it again at an exact 3x puts the two
samples in a 3:1 ratio, and two scales in a 3:1 ratio beat at the base period:
the repeat the second sample was meant to hide reappears as a beat. A
non-integer ratio decorrelates them, and the codebase already relies on this
(`DETAIL_REPEATS = 3.7` for the 0.324 m detail normal, for the same reason). So
the second sample is 3.7x, 44.4 m, and the two periods are incommensurate over
the range the plateau is seen.

## The measurement rule for this branch

Surface claims use the horizontal method: the per-row power spectrum with each
row's own metres per pixel, so distance is held constant and only the surface
varies. The along-the-view profile is contaminated by distance-dependent
shading - fog, grazing light, the material mix - and must not be read as
surface. Measured that way on the spawn frame, the plateau's own surface
structure stops at about a metre: 3-10 cm carries 48% of the energy on the
gravel side and 9% on the ripple side, 10-30 cm 31% and 38%, 30 cm-1 m 19% and
44%, 1-3 m 2% and 9%, and above 3 m about 0.2%. That is the band this branch
fills.

## The beat question, measured rather than hoped

Two ripple fields over the same ground at similar wavelengths beat at a period
of metres, and that reads as a pattern in the sand. So the far set's own
structure was measured instead of assumed: `farSandHeight` sampled at 256 over
its 12 m tile, detrended, radially binned.

    3.00-6.00 m   47% of the energy
    1.50-3.00 m   50%
    0.75-1.50 m    3%
    below 0.75 m   0%

It carries nothing below 0.75 m at all - a 4.7 cm texel cannot, and the field
does not try. So the far set has no ripple in it, and the near ripple (10 cm)
against it cannot beat at a visible scale: two fields at 0.1 m and 1.5 m beat
at 10.7 cm, which is under a pixel from about 2 m out. The 8 to 13 m overlap is
a blend of two different bands, not two copies of one.

The beat that does exist is the far set against itself, at its 12 m and 44 m
samples, and that is what the 3.7x ratio is for.

## Correction: the band sample was never missing

The capture that followed this branch's first four commits measured the ground's
high-pass RMS at 0.0360 against main's 0.0351 in the 3 to 10 m band and 0.0233
against 0.0228 in the 10 to 40 m band. Two percent, both bands: a no-op.

The reason is a guard that never fired. `isTwoSetGround` was a WeakSet keyed on
the material object, and the clipmap draws with a **clone** of the plateau's
material (`materialFor` clones per surface kind). A clone is not in a WeakSet, so
`setSurfaceMetres` believed the plateau was not two-set, wrote the nine-tile band
sample into the detail slot, and evicted the camp's dust. Two consequences, both
of which invalidate the premise this branch was built on:

1. **The 10.8 m band sample has been running on the plateau all along**, through
   the detail slot. The "0.4 m to 26 m band is empty" reading was wrong: the
   layer was there and the frame still read flat. The chunk's own band sample was
   a duplicate of it, which is what the two percent measured.
2. **The dust blend has never been drawn.** `albedoSecond` was the base map, so
   the shader mixed the sand with itself. Whatever brown the camp clearing has in
   any frame to date is the vertex-colour tone, not the dust.

So the ground reads flat for a reason that is not surface detail: the aerial
perspective, which the terrain agent measured at 0.22 off the sky. A mid-scale
albedo layer was never the answer, and this branch's job is now the apron blend
plus the guard fix that lets the dust exist.

The fix: the parameter marker survives `clone()` and the WeakSet does not, and
the clipmap passes the original material's answer in explicitly, because a clone
cannot answer for itself.

### The chunk's own band sample is deleted

It was the third change in `THREE_SET_GROUND_ALBEDO` and it is gone. It fetched
the base map again at nine tiles and blended it in with `detailMode_overlay`,
unguarded, and that function is not a brightener below 0.5: it returns
`2*c1*c2`. On the plateau c1 is the sand map's own linear value, 0.2 to 0.35,
and c2 is the same map at another texel, so the product lands near 0.3 and the
result is c1 times about 0.6. Per channel the ratios are 0.61 in red, 0.62 in
green and 0.68 in blue - the channel that loses most is the one whose two texels
are smallest - so the overlay did not only darken the sand, it cooled it.

That is the darkening the matched-base capture found, and it is why the branch
was darker than main even with both frames on the same base. Main's plateau
never had this term: its nine-tile sample sat in the detail slot, and the
two-set chunk's own copy uses that slot as a mix partner and never applies the
stock detail overlay, so on main the sample was mixed with itself. This chunk
applied it as a real overlay on top of the rotated 1/2.7 sample.

The four patches also inverted, and the mix explains that rather than the
overlay: the band ran before the gravel mix, so inside the box
`mix(albedoTexture, albedoGravel, gravelWeight)` put the gravel albedo back for
`gravelWeight` of the pixel and discarded that share of the darkening. Outside
the box the gravel weight is zero and the darkened sand is final. A darkening
that shrinks as the gravel weight rises is the signature of a term applied
ahead of the mix.

Deleted rather than guarded, because the term had no job. It bought two percent
of high-pass RMS in both the 3-10 m and the 10-40 m bands, and the rotated
1/2.7 sample in the same chunk already carries the large-scale break-up.

The flatness is not the ground's spectrum. Surface structure measured by the
horizontal method stops at about a metre, and the band this branch set out to
fill was mid-scale albedo. The frame reads flat because of the aerial
perspective, measured at 0.22 off the sky, which is haze between the eye and
the ground and not a property of the ground. No albedo layer fixes that.

## The apron's field, measured

The apron is a weight now, not a material switch: `surfaceAt` used to return the
gravel set for every point the cut test liked, and the gravel set is the blend's
third SET - a pair of maps - so that region was drawn by a material with no blend
in it and the weight was never read there. One material and the weight does the
work, the same fix the clearing's dust needed.

The field's statistics, sampled on a 0.25 m grid around a representative 20 by 7 m
cut placed near the camp - not the level's real cuts, which come from the manifest
and need a boot, so these numbers are about the field's behaviour on a cut of that
size and shape rather than about that exact geometry:

    wander slope          mean 0.302 m/m, max 1.108 m/m
    mid-band gradient     67.5% of samples steeper than 1 m/m
    crossings, 60 m lip  8 (one every 7.5 m)
    crossings, midpoint  2

Two readings of that, and they point the same way:

- The wander is doing its job. A contour that crosses a line parallel to the cut
  every 7.5 m is ragged, and nothing flips per metre, so a footstep boundary built
  on the thresholded field cannot chatter.
- The band is not one metre of visible transition. Two thirds of it is steeper
  than 1:1, so the mix is crisper than the nominal width in most places. If a
  softer edge is ever wanted, widen `band`; do not narrow `wander`, which would
  straighten the contour back toward the rectangle offset this replaced.

The frame this predicts: a crisp gravel line with a soft shoulder. A wide smear
would mean the weight is being sampled at the wrong scale, not that the band is
too wide.
