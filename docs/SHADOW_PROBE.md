# Reading a shadow map's contents

A frame tells you whether a shadow *appears*. It does not tell you whether the
shadow map *contains anything*, and those are different failures: an empty map
and a map nobody samples look the same on screen and have nothing in common as
bugs.

This is the direct read. It needs no screenshot, no timing and no diff, so it
cannot be fooled by when a frame was captured.

## Method

Sample the light's shadow-map depth texture through a fullscreen quad into the
default framebuffer, then `readPixels` the result.

```js
// run in the page with the engine exposed (the capture builds expose it as
// window.__ECHO_ENGINE__). Returns a count of non-white texels and the range.
const readShadowMap = (app, light, sample = 128) => {
  const gl = app.graphicsDevice.gl;
  const rt = light._shadowMap && light._shadowMap.renderTargets && light._shadowMap.renderTargets[0];
  if (!rt) return { error: 'no shadow map render target' };
  const impl = rt.depthBuffer && rt.depthBuffer.impl;
  const depth = impl && (impl._glTexture || impl.texture);
  if (!depth) return { error: 'depth buffer is not a texture' };

  const vs = `#version 300 es
    in vec2 p; out vec2 uv;
    void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
  const fs = `#version 300 es
    precision highp float; in vec2 uv; out vec4 o; uniform highp sampler2D u;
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
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
  gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.CULL_FACE);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, 3);

  const pixels = new Uint8Array(sample * sample * 4);
  gl.readPixels(0, 0, sample, sample, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  let nonZero = 0, min = 255, max = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const v = pixels[i];
    if (v > 0) nonZero += 1;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { width: rt.width, height: rt.height, sampled: sample * sample, nonZero, min, max };
};
```

## The control, and why you must run it

A read that returns zeros proves nothing until the same code has returned
non-zeros from a texture you know is populated. Sample any material's
`diffuseMap.impl._glTexture` through the identical path first. If the control
comes back with a range, the method works and the zeros are real.

## What the numbers mean

- **All texels 0** — nothing was ever written. The shadow pass is not rendering
  the casters into the map; the fault is upstream of sampling and no material,
  bias, filter or receiver change can produce a shadow.
- **All texels 255** — the map was cleared to far and nothing was drawn into it.
  Same conclusion.
- **A range of depths** — the map is written. A missing shadow is then a
  sampling or receiver problem, and the search moves to the material side.

## First measurement on THE LAST ECHO

Main `dd98880`, live build, camera at the camp, 128 by 128 samples, texture
filtering forced to NEAREST (a depth texture is not filterable; sampling it
through a LINEAR filter returns zeros and would fake an empty map):

```
shadow map depth : nonZero 0     of 16384   min 0   max 0
control (colour) : nonZero 16384 of 16384   min 100 max 116
```

The method is sound and the map holds no usable depth.

What the surrounding reads say, and they are the reason the numbers above are
not the end of the story:

- `renderer._shadowDrawCalls` is **75** every frame, and 0 when the casters are
  un-flagged, so the pass really does issue draws.
- `renderer._shadowMapUpdates` is 1 per frame and `_shadowMap.cached` is false,
  so the map is being refreshed, not frozen from a stale frame.
- `_shadowMap.texture` and `renderTargets[0].depthBuffer` are the same object
  and the same GL texture, so the texture read here is the texture the light
  samples.

Draws issued, map refreshed, same texture sampled, and every texel at 0. Depth 0
is the near plane, so the most consistent reading is that every caster is
projecting to the near plane: the shadow camera's matrix collapses the scene
rather than framing it. The next read is the shadow camera's own projection
matrix and its near and far, taken in the same breath as these counters.
