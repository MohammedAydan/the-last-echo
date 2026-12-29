# Reading a shadow map's contents

A frame tells you whether a shadow *appears*. It does not tell you whether the
shadow map *contains anything*, and those are different failures: an empty map
and a map nobody samples look the same on screen and have nothing in common as
bugs.

This is the direct read, done properly. Getting it wrong is easy and the wrong
answer looks exactly like a real one, so this document is mostly about the two
ways it goes wrong. Both were committed here first.

## The read

Sample the light's shadow-map depth texture through a fullscreen quad into the
**default framebuffer**, then `readPixels` the colour result.

The one thing that decides whether this works is the sampler type. PlayCanvas
creates shadow depth textures with `TEXTURE_COMPARE_MODE =
COMPARE_REF_TO_TEXTURE`, so the texture is a **`sampler2DShadow`**, not a
`sampler2D`. Sampling it as `sampler2D` is `INVALID_OPERATION` and returns
zeros.

```js
// run in the page with the engine exposed (the capture builds expose it as
// window.__ECHO_ENGINE__)
const readShadowMap = (app, light, reference = 0.5, sample = 128) => {
  const gl = app.graphicsDevice.gl;
  const rt = light._shadowMap && light._shadowMap.renderTargets[0];
  if (!rt) return { error: 'no shadow map render target' };
  const impl = rt.depthBuffer && rt.depthBuffer.impl;
  const depth = impl && (impl._glTexture || impl.texture);
  if (!depth) return { error: 'depth buffer is not a texture' };

  // confirm the sampler type before choosing one
  gl.bindTexture(gl.TEXTURE_2D, depth);
  const compareMode = gl.getTexParameter(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE);
  const isCompare = compareMode === gl.COMPARE_REF_TO_TEXTURE;

  const vs = `#version 300 es
    in vec2 p; out vec2 uv;
    void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
  const fs = isCompare ? `#version 300 es
    precision highp float; in vec2 uv; out vec4 o;
    uniform highp sampler2DShadow u; uniform float ref;
    void main() { float d = texture(u, vec3(uv, ref)); o = vec4(d, d, d, 1.0); }`
  : `#version 300 es
    precision highp float; in vec2 uv; out vec4 o;
    uniform highp sampler2D u;
    void main() { float d = texture(u, uv).x; o = vec4(d, d, d, 1.0); }`;

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl.VERTEX_SHADER, vs));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const location = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(location);
  gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);

  gl.useProgram(program);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, depth);
  gl.uniform1i(gl.getUniformLocation(program, 'u'), 0);
  if (isCompare) gl.uniform1f(gl.getUniformLocation(program, 'ref'), reference);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
  gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.CULL_FACE);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, 3);

  const pixels = new Uint8Array(sample * sample * 4);
  gl.readPixels(0, 0, sample, sample, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  const glError = gl.getError(); // must be 0. anything else and the numbers below are noise
  let nonZero = 0, min = 255, max = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const v = pixels[i];
    if (v > 0) nonZero += 1;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { compareMode, isCompare, reference, width: rt.width, height: rt.height,
           sampled: sample * sample, nonZero, min, max, glError };
};
```

**Check `glError` before you read `nonZero`.** A non-zero `glError` means the
call was rejected and the buffer still holds the zeros it was allocated with.
That is indistinguishable from an empty map by inspection, and it is how this
document was wrong twice.

## Two ways to read a depth texture and get zeros for your trouble

**1. `readPixels` straight off the depth attachment.** WebGL2 does not allow a
`DEPTH_COMPONENT` read. The call raises `INVALID_ENUM` (1280) and leaves the
destination buffer untouched, so it returns the zeros you allocated it with.
The framebuffer can be `COMPLETE` and the texture real; the read is still
forbidden. Read the colour result of a shader instead.

**2. Sampling it as a plain `sampler2D`.** With `TEXTURE_COMPARE_MODE =
COMPARE_REF_TO_TEXTURE`, the texture must be bound to a `sampler2DShadow`. A
plain `sampler2D` sampling it is `INVALID_OPERATION` (1282) and returns zeros.

## The control, and what it does not cover

A read that returns zeros proves nothing until the same code has returned
non-zeros from a texture you know is populated. Sample any material's
`diffuseMap.impl._glTexture` through the identical path first.

**But a colour control only proves the colour path.** It cannot cover the
sampler type, the compare mode, or the read format, because it differs from the
depth texture in exactly those respects. Both failures above survived a passing
colour control. The control that counts is the one that differs in nothing but
the thing you are testing: bind the same depth texture twice, once as
`sampler2DShadow` and once as `sampler2D`, and compare `glError` between them.

## What the numbers mean

With `COMPARE_REF_TO_TEXTURE` and `COMPARE_FUNC = LEQUAL` at reference `r`, the
shader returns **1.0 where the stored depth is greater than or equal to `r`**,
and 0.0 where it is nearer than `r`. So:

- **Every texel 255** (all comparisons pass) at `r = 0.5` means every texel
  holds at least 0.5. With a clear depth of 1.0, that is a map **cleared to far
  and never drawn into**. The fault is upstream of sampling, in the write path.
- **Every texel 0** at `r = 0.5` means every texel is nearer than 0.5. That is
  not a plausible scene; suspect the sampler type or an error.
- **A mix** means the map holds geometry. A missing shadow is then a sampling,
  bias or receiver problem, and the search moves to the material side.

Sweep the reference across a few values to get more than one bit per texel: at
`r = 0.1, 0.5, 0.9` you can tell "cleared to far" from "everything at the near
plane" from a real distribution.

## The two rules this cost three hours to learn

**Units.** Four times in one night a number was right and its unit, its path or
its cache state was wrong. `[0, 0, 1, 1]` on a 2048-square target is a
*normalised* rect covering the whole map, not a one-pixel corner.
`directionalCascades[0]` in the engine is `[new Vec4(0, 0, 1, 1)]` and the
engine multiplies it by the resolution wherever it needs pixels. A `0.2`
shadow bias in the component reaches the light as `-0.002`. Before a number
becomes a conclusion, name its unit and say where it came from.

**Retractions.** A retraction has to be taken through the same code path as the
number it retracts. This document's author retracted a correct conclusion after
measuring a *different*, illegal read and generalising from it, and had to
retract the retraction twenty minutes later. If the new read did not go through
the same instrument as the old one, it is a second measurement, not a
correction.

## First measurement on THE LAST ECHO

Main `dd98880` and later heads, live build, camera at the camp, 128 by 128
samples.

Both wrong instruments first, for the record:

```
readPixels off the depth attachment   INVALID_ENUM (1280)         0 of 16384
sampler2D over the depth texture      INVALID_OPERATION (1282)    0 of 16384
control (material colour map)         no error                  16384 of 16384, min 100 max 116
```

And the read that is legal:

```
TEXTURE_COMPARE_MODE    34894   COMPARE_REF_TO_TEXTURE
TEXTURE_COMPARE_FUNC    513     LEQUAL
sampler2DShadow at 0.5  no error   16384 of 16384   min 255   max 255
```

**Every texel at or beyond the reference.** The shadow map is cleared to far and
nothing is written into it. The conclusion the two broken instruments reached
was right, which is worth saying plainly: being right by luck for three hours is
not the same as being right, and only the third read can tell the difference.

What the surrounding state says, and none of it is a sampler problem:

- `renderer._shadowDrawCalls` is **75** every frame, and 0 when the casters are
  un-flagged, so the pass really does issue draws.
- `renderer._shadowMapUpdates` is 1 per frame and `_shadowMap.cached` is false,
  so the map is refreshed, not frozen.
- `_shadowMap.texture` and `renderTargets[0].depthBuffer` are the same GL
  texture, so the read texture is the texture the light samples.
- The shadow viewport is the whole map: `shadowViewport` and `shadowScissor` are
  `[0, 0, 1, 1]`, normalised, on a 2048-square target.
- Depth state during the pass: clear depth **1.0**, function **LEQUAL**, writes
  **enabled**. A cleared map reads 1.0, so the zeros were never the clear value.
- The shadow camera's projection is a textbook orthographic matrix, near 0.01,
  far 21.55, ortho height 46.83, and the first caster is 12.62 m inside that
  range.

**Draws issued, map refreshed, correct texture, correct viewport, clean depth
state, caster inside the frustum, and the target comes back at the far plane.**

## Where to start next

The write path, not the sampler. In order:

1. **Scissor.** `shadowScissor` is normalised like the viewport, but confirm the
   pass does not leave a stale pixel scissor bound from a previous pass.
2. **Render target binding.** Confirm the framebuffer bound during the shadow
   draw calls is `renderTargets[0]` of the light being drawn. Bind the target
   yourself, draw one caster by hand, and read it: that separates "the pass does
   not reach the target" from "the casters are discarded on the way".
3. **Depth write and colour mask on the material side.** A caster whose material
   disables depth writes, or whose `depthBias` pushes it past far, writes
   nothing. 75 casters all doing that points at a scene-wide default rather than
   at the casters.
4. **Vertex stage.** If the shadow map's view-projection is correct but the
   casters' own model matrices are wrong in the shadow pass, every triangle
   lands outside the map. Draw a single known caster with an identity model
   matrix and read again.

The capture is the faster answer to "do shadows appear at all". This probe is
the answer to "why not", and it now works.
