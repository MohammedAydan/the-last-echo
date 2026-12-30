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
