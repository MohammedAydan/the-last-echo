# The ground tile's 1.2 m period, and the tool that could not see it

The plateau's sand texture repeats every 1.2 m. The eye finds that period, and a
period the eye can name is a period the eye reads as wallpaper. This records what
was tried, what the frames said, and what is still open.

## What is in the game now

The tile is 1.2 m and the ripple inside it is 13 cm, which is what wind-blown sand
does. The uv is displaced by a noise field five metres across with an amplitude of
0.24 m, so two tiles a metre apart no longer arrive in the same phase.

In the frame that shows as crests that branch and merge instead of running
parallel. It is not a fix: look for it and the repeat is still there. It is better
than what was there, it costs no performance, and it does not touch the ripple.

## The numbers that were produced, and the one that does not work

Every variant was rendered from the same camera at 1600x900, in one workflow, and
measured the same way.

| variant | mean channel diff vs main | pixels differing | nearContrast | tile-band autocorrelation peak |
| --- | --- | --- | --- | --- |
| main (no warp) | - | - | 50.61 | 0.189 / 0.176 |
| 0.18 m over 12 m | 10.32 | 47.3% | 50.04 | 0.189 / 0.176 |
| 0.50 m over 12 m | - | - | 48.75 | 0.202 / 0.203 |
| 0.24 m over 5 m (shipped) | 10.56 | 47.5% | 50.35 | 0.193 / 0.192 |

**The autocorrelation peak does not measure what it was asked to measure.** It
reads about 0.19 for every variant, including `main` where the rhythm is at its
most obvious. Sand is self-similar: for any displacement there is some lag where a
row still correlates with itself, so the number reports "this is a texture" and
not "this texture has a period". It was produced for four variants and discarded
for all four. The decision was made from the frames.

That is the seventh time tonight a tool measured something adjacent to the
question and the number looked like an answer. Recorded here so the next person
does not build on this one.

## Why the tile was not simply made smaller

A 0.3 m tile was built and rendered. The repeat went, and the ground went with it:
the features inside a tile shrink with the tile, so the 13 cm ripple was one
quarter the size on screen and the mip chain averaged it away a quarter of the
distance out. The near ground read as a smooth surface with noise on it, and the
plateau from 37 m out lost its texture entirely. Smaller is not the answer to a
period; it is the same period, closer together, with less inside it.

## What is still open

- **Stochastic or hex tiling** would break the period properly. It costs three
  texture samples where there is one, on a build measured at 1.3 fps on a shared
  L40S. The frame rate is worth more than the tile, so it waits.
- **The period is still findable.** The warp moves the phase by 36% of a tile per
  tile; it does not remove the tile. A capture at a shallow angle with the sun
  across the ripple will still show it.
