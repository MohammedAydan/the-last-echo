# What lights the sand, and why the fill was the wrong lever

Recorded before the change, because the split is the thing that decides it and
it was derived twice from the wrong assumption.

## The split, per unit of dDiffuseLight on horizontal sunlit sand

| term | arithmetic | value |
| --- | --- | --- |
| sun | intensity 1.05 x colour (1, 0.94, 0.88) x NdotL at 22 degrees (0.375) | 0.373 |
| atlas | E/pi 1.750 x skyboxIntensity 0.4 | 0.700 |
| fill | 0.12 x colour x the same 0.375, aimed with the sun | 0.028 |
| total | | 1.101 |

Shadowed sand is the atlas alone: 0.700. So lit to shadow is 1.101 / 0.700 =
**1.57**, against a measured 1.49 on the spawn frame - within 5%, and the ratio
is the robust part because both ends pass through the same exposure and the same
curve.

Sunlit sand is therefore 34% sun and 64% atlas. The sun is underpowered, and
cutting the fill lowers both ends together.

## The second reason, which is the one that would have cost a morning

`skyboxIntensity` is not an ambient knob. `processEnvironment` is
`color * skyboxIntensity` for the lit shaders' ambient, and the skybox is drawn
through the same intensity. Cutting it to raise lit-to-shadow dims the sky by
the same factor, and the sky is the brightest thing in the frame. To reach 2.26
on the ratio alone, skyboxIntensity would go 0.4 to about 0.18 and take the sky
with it. That trade is not available.

So the lever is the sun, and the cost is that sunlit sand brightens with it: at
ratio 3.0 sunlit sand goes from 1.101 to 2.36 while the sky does not move, so
the exposure or the grade has to absorb the difference.

## The option not taken

A material with `useSkybox = false` falls back to `AMBIENTSRC_CONSTANT` and
takes `scene.ambientLight` instead of the atlas, which would give the ground an
indirect knob that does not touch the sky. It is not taken because it also costs
the atlas's directional variation on the ground - blue from above, warm from the
horizon - and that split is most of what makes the sand read as outdoors. It
stays the fallback if raising the sun blows the sunlit end.
