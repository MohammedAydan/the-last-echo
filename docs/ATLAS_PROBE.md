# Does a shadow need a bounce term?

No. Measured on one build, one pose, with only the environment atlas changed.

This is written down because "the shadows need a bounce term" was on the list
for a day, and two changes were planned against it before anything measured the
light that actually reaches a shadow. It is a measured no, and the measurement
is cheap enough to repeat.

## The measurement

Two frames from the same pose, the same build, the same exposure (0.7) and the
same tone curve. The only difference is `scene.envAtlas`: present in one, null in
the other. Values are what the frame emits, so every comparison below is a
comparison of two pictures through one curve, with no unit conversion anywhere.

| region | with atlas | without | atlas share |
| --- | --- | --- | --- |
| darkest 5% | 0.0240 | 0.0022 | 0.0218 |
| darkest 10% | 0.0352 | 0.0054 | 0.0298 |
| median ground | 0.0988 | 0.0362 | 0.0626 |

Taken as the shadowed decile, the atlas delivers 0.0202 of the 0.0230 total:
**88% of the light in the deepest shadow comes from the environment atlas**, and
the frame without it is 8.2 times darker there. The atlas is not only arriving,
it is the only path to shadow colour in this scene.

## Why an absolute comparison would have said the opposite

An earlier check compared shadowed sand against `albedo x sky irradiance x
skyboxIntensity` and found it fifteen times too low, which reads as "the atlas is
not reaching the ground". That comparison was wrong twice.

1. **The pi is already in the convolution.** `EnvLighting.generateAtlas` builds
   the ambient region with `distribution: "lambert"`, which runs
   `prefilterSamplesUnweighted`: it averages samples drawn from a
   cosine-distributed set, with no per-sample cosine weight and no further
   division. The average of a sky over cosine-distributed directions *is* the
   irradiance divided by pi. `addAmbient` then applies `processEnvironment`,
   which is `color * skyboxIntensity`, and adds it to `dDiffuseLight`, which the
   BRDF multiplies by albedo. The chain is `albedo x (E/pi) x skyboxIntensity`.
   Measured for the level's sky, `E = 5.498`, so the product is
   `0.206 x 1.750 x 0.4 = 0.144` scene-linear, not `0.453`.
2. **The frame's numbers are not scene radiance.** They are what the tone curve
   emitted. A radiance compared against a tonemapped pixel is a comparison
   between a quantity and a picture; the ratio read off it is not the ratio of
   the light.

The lesson is the method, not the arithmetic: change one thing, keep everything
else, and compare two frames through the same curve.

## The lower hemisphere, in case it comes up again

The lighting file is `qwantani_sunrise_puresky.hdr`, 1024x512, a pure-sky
capture. Cosine-weighted, in the file's own units:

| quantity | luminance | R/B |
| --- | --- | --- |
| sky irradiance, surface facing up | 5.498 | 0.536 |
| what a sand floor of albedo 0.206 emits, as irradiance on a downward surface | 1.133 | 0.536 |
| the file's lower hemisphere as it stands | 2.399 | 0.623 |
| the lower hemisphere rebuilt as mirrored-sky x albedo | 1.133 | 0.536 |

The file's lower hemisphere already delivers **2.1 times** what a sand floor
reflecting this sky would give, and it is already warmer than that bounce.
Rebuilding it would have made shadows dimmer and cooler.

It also could not have worked: the file carries no sunlit ground. Its sun
contributes 0.023 of the 5.498 sky irradiance (515 texels above 8 radiance of
524,288, and `prepareLightingSky` clamps the disc anyway). The warm bounce
everyone wanted is sand lit by the sun, and the sun's energy in this scene lives
in the directional light, not in the atlas.

## The flat ambient is not in this scene's shader

`StandardMaterial` picks its ambient source in `updateLightingOptions`:
`AMBIENTSH` if the material has an ambient SH, otherwise `ENVALATLAS` if there is
a scene atlas and a reflection source, otherwise `CONSTANT`. `scene.ambientLight`
is read only under `CONSTANT`. Every material that reflects the environment atlas
therefore ignores it.

That is why eleven times the flat ambient moved the deepest shadow by one unit:
it was not in the shader. The sRGB correction to it was still a real bug fix - a
term arriving eleven times darker than intended is a bug - but it cannot colour a
shadow in this scene, and no ambient constant can.

## What to do instead, when a shadow looks wrong

An A/B with the atlas on and off, one pose, one build. If the delta is near zero
the atlas is not arriving and the defect is in the delivery path. If the delta is
large and the level is still low, the path is fine and the albedo or the exposure
is the problem. Either way the answer arrives in one run.
