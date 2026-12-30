# The weight arm: what each outcome means, written before the frame

The `?weight=show` arm paints the blend's own state into the ground. Red is the
weight the three-set chunk computed, green is 1 when the AO slot is compiled into
that variant, blue is zero. This is the prediction for each outcome, written before
the frame exists so it can be wrong in public.

## If green is 0

The AO slot is not in the drawn variant, and the chunk took its other branch:

    #elif defined(STD_DIFFUSE_VERTEX)
        float setWeight = saturate(vVertexColor.a);
        float gravelWeight = 0.0;

Then, and these are checkable rather than rhetorical:

1. **The apron has never been drawn and cannot be.** `gravelWeight` is 0 by
   construction on that branch, so the gravel mix and the gravel relief both run
   against zero. The apron's missing weight argument (fixed on the series, not on
   this arm) would have been the second fault behind a first one.
2. **The dust follows the vertex alpha, whose resolution is the clipmap's** - 0.15 m
   under the player, 19.2 m at the horizon. In the show frame, red should follow
   triangle edges close to the camera and become a smooth wash further out.
3. **On the outer levels a single vertex inside the 16 m clearing influences a
   triangle tens of metres wide**, so red out there should be neither 1 nor 0 but
   something in between that changes with the level's vertex spacing. That is the
   shape of the band we have been chasing: broad, full width, and varying with
   angle because the level boundaries do.

**The falsifier:** red at exactly 1.0 on every ground pixel beyond the box. If the
vertex alpha is 1 out there, point 3 is wrong, and since a weight of 1 makes the
detail slot unreachable, the darkening would not be in this chunk at all - it would
be somewhere the batch touched, and the batch becomes the suspect.

**What would then be the fix:** the map has to be sampled, so the variant has to
carry the define. The two candidate causes are the ones worth separating first -
the material compiled before the aoMap was installed, or the clone's variant key
built without it - and the next instrument is a page-side read of the compiled
fragment source, not another pixel measurement.

## If green is 1 and red is 1 across the far ground

The map is sampled and clamps to its border out there. Then the mip chain is back
as the explanation for the band: the 1x1 level of a 64 m box holding a 16 m clearing
reads about 0.80, and every distant pixel reads it. The pinned arm would then have
been mis-armed rather than uninformative, and `?weight=white` needs checking before
it is trusted again.

## If green is 1 and red varies across the far ground

The map is being read *inside* its box out there, which means the aoMap transform
and the bake disagree about where the box is. The check is arithmetic, not a frame:
`uv = world / box + (0.5 - centre / box)` puts the box at centre plus or minus half
its width, and anything else is the defect.

## What not to conclude from any of it

That the blend is wrong. The blend runs on one material for every clipmap level by
construction, and the far levels are the same sand continuing. Whatever this frame
shows, the blend belongs on those levels; what is in question is whether the weight
it reads is the field's answer or the sampler's.
