/**
 * Procedural environment pieces: sky gradient, sun disc, ground material.
 *
 * These are generated in code (plan section 4.6 "procedural/code-generated")
 * rather than licensed textures: they cost no VRAM budget worth counting and
 * keep the first look of the level inside the performance envelope.
 */
import { Color, Entity, PIXELFORMAT_RGBA8, StandardMaterial, Texture, Vec2, type Application } from "playcanvas";

const makeCanvas = (width: number, height: number): CanvasRenderingContext2D => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("2D canvas context unavailable");
  return context;
};

/** Vertical dawn gradient: deep blue overhead to pale sand at the horizon. */
const skyTexture = (app: Application): Texture => {
  const context = makeCanvas(4, 256);
  const gradient = context.createLinearGradient(0, 0, 0, 256);
  gradient.addColorStop(0.0, "#22334d");
  gradient.addColorStop(0.45, "#5c6b7f");
  gradient.addColorStop(0.72, "#c2a87f");
  gradient.addColorStop(1.0, "#e6cfa6");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 4, 256);
  const texture = new Texture(app.graphicsDevice, { width: 4, height: 256, format: PIXELFORMAT_RGBA8, mipmaps: false });
  texture.setSource(context.canvas);
  return texture;
};

/**
 * Deterministic value noise for a sand surface. No Math.random: the same build
 * always produces the same texture, so a visual difference is never blamed on
 * a random seed.
 */
const sandTexture = (app: Application, size = 512): Texture => {
  const context = makeCanvas(size, size);
  const image = context.createImageData(size, size);
  const hash = (x: number, y: number): number => {
    const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return value - Math.floor(value);
  };
  const smooth = (x: number, y: number): number => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = hash(x0, y0);
    const b = hash(x0 + 1, y0);
    const c = hash(x0, y0 + 1);
    const d = hash(x0 + 1, y0 + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let value = 0;
      let amplitude = 0.5;
      let frequency = 0.045;
      for (let octave = 0; octave < 4; octave += 1) {
        value += smooth(x * frequency, y * frequency) * amplitude;
        amplitude *= 0.5;
        frequency *= 2.1;
      }
      const grain = hash(x * 1.7, y * 2.3) * 0.12;
      const shade = 0.62 + value * 0.42 + grain;
      const index = (y * size + x) * 4;
      image.data[index] = Math.min(255, shade * 214);
      image.data[index + 1] = Math.min(255, shade * 184);
      image.data[index + 2] = Math.min(255, shade * 141);
      image.data[index + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new Texture(app.graphicsDevice, {
    width: size,
    height: size,
    format: PIXELFORMAT_RGBA8,
    mipmaps: true,
    addressU: 2, // ADDRESS_REPEAT
    addressV: 2,
  });
  texture.setSource(context.canvas);
  return texture;
};

export interface EnvironmentHandle {
  readonly sky: Entity;
  readonly sun: Entity;
  readonly groundMaterial: StandardMaterial;
  dispose(): void;
}

export const buildEnvironment = (app: Application, bounds: { x: number; z: number }): EnvironmentHandle => {
  const sky = new Entity("sky");
  const skyMaterial = new StandardMaterial();
  skyMaterial.useLighting = false;
  skyMaterial.useFog = false;
  skyMaterial.emissive = new Color(1, 1, 1);
  skyMaterial.emissiveMap = skyTexture(app);
  skyMaterial.cull = 0; // draw both sides: the dome is seen from inside
  skyMaterial.depthWrite = false;
  skyMaterial.update();
  sky.addComponent("render", { type: "sphere", material: skyMaterial });
  const radius = Math.max(bounds.x, bounds.z) * 0.8;
  sky.setLocalScale(radius, radius, radius);
  app.root.addChild(sky);

  const sun = new Entity("sun-disc");
  const sunMaterial = new StandardMaterial();
  sunMaterial.useLighting = false;
  sunMaterial.useFog = false;
  sunMaterial.emissive = new Color(1, 0.93, 0.78);
  sunMaterial.update();
  sun.addComponent("render", { type: "sphere", material: sunMaterial });
  const sunDistance = radius * 0.85;
  sun.setLocalScale(radius * 0.06, radius * 0.06, radius * 0.06);
  sun.setPosition(sunDistance * 0.55, sunDistance * 0.42, -sunDistance * 0.7);
  app.root.addChild(sun);

  const groundMaterial = new StandardMaterial();
  groundMaterial.diffuse = new Color(1, 1, 1);
  groundMaterial.diffuseMap = sandTexture(app);
  groundMaterial.diffuseMapTiling = new Vec2(bounds.x / 6, bounds.z / 6);
  groundMaterial.useMetalness = false;
  groundMaterial.gloss = 0.08;
  groundMaterial.update();

  return {
    sky,
    sun,
    groundMaterial,
    dispose: () => {
      skyMaterial.diffuseMap?.destroy();
      skyMaterial.emissiveMap?.destroy();
      groundMaterial.diffuseMap?.destroy();
      skyMaterial.destroy();
      sunMaterial.destroy();
      groundMaterial.destroy();
      sky.destroy();
      sun.destroy();
    },
  };
};
