/**
 * Scene construction from a validated level.
 *
 * Entities whose asset is registered and ready are loaded from their GLB;
 * assets still marked pending render as stand-in volumes of the right size, so
 * a level can be walked before its content exists without pretending the
 * content is there.
 */
import { Application, Color, Entity, FOG_LINEAR, StandardMaterial, Vec3, type GraphNode } from "playcanvas";
import type { ResolvedLevel } from "@echo/level-loader";
import { buildEnvironment, type EnvironmentHandle } from "./environment.js";

export interface SceneHandle {
  readonly root: Entity;
  readonly camera: Entity;
  readonly entityCount: number;
  readonly environment: EnvironmentHandle;
  dispose(): void;
}

const NAMESPACE_COLOURS: Readonly<Record<string, Color>> = {
  prop: new Color(0.55, 0.5, 0.42),
  env: new Color(0.72, 0.63, 0.45),
  char: new Color(0.35, 0.42, 0.55),
  audio: new Color(0.85, 0.6, 0.2),
  ui: new Color(0.9, 0.9, 0.9),
  vfx: new Color(0.5, 0.7, 0.8),
  anim: new Color(0.6, 0.4, 0.6),
  mat: new Color(0.5, 0.5, 0.5),
};

const STAND_IN_SIZE = 0.6;

const standInMaterial = (colour: Color, emissive: boolean): StandardMaterial => {
  const material = new StandardMaterial();
  material.diffuse = colour;
  material.specular = new Color(0.05, 0.05, 0.05);
  material.useMetalness = false;
  if (emissive) material.emissive = new Color(colour.r * 0.35, colour.g * 0.35, colour.b * 0.35);
  material.update();
  return material;
};

export const buildScene = (
  app: Application,
  level: ResolvedLevel,
  instances: ReadonlyMap<string, Entity> = new Map(),
): SceneHandle => {
  const root = new Entity("level-root");
  app.root.addChild(root);

  const bounds = level.manifest.worldBounds;
  const environment = buildEnvironment(app, bounds);

  const ground = new Entity("ground");
  ground.addComponent("render", { type: "box", material: environment.groundMaterial });
  ground.setLocalScale(new Vec3(bounds.x, 0.2, bounds.z));
  ground.setPosition(0, -0.1, 0);
  const groundRender = (ground as Entity & { render?: { receiveShadows: boolean } }).render;
  if (groundRender !== undefined) groundRender.receiveShadows = true;
  root.addChild(ground);

  const standInMaterials: StandardMaterial[] = [];

  for (const entity of level.entities) {
    const loaded = instances.get(entity.id);
    if (loaded !== undefined) {
      const scale = entity.scale ?? 1;
      loaded.setPosition(entity.position[0], entity.position[1], entity.position[2]);
      loaded.setEulerAngles(0, entity.yaw, 0);
      loaded.setLocalScale(scale, scale, scale);
      loaded.forEach((node: GraphNode) => {
        const renderable = node as GraphNode & { render?: { castShadows: boolean; receiveShadows: boolean } };
        if (renderable.render !== undefined) {
          renderable.render.castShadows = true;
          renderable.render.receiveShadows = true;
        }
      });
      root.addChild(loaded);
      continue;
    }

    const namespace = entity.asset.assetId.split(".")[0] ?? "prop";
    const colour = NAMESPACE_COLOURS[namespace] ?? new Color(0.6, 0.6, 0.6);
    const material = standInMaterial(colour, entity.interactive);
    standInMaterials.push(material);

    const node = new Entity(`standin:${entity.id}`);
    node.addComponent("render", { type: "box", material });
    node.setLocalScale(STAND_IN_SIZE, STAND_IN_SIZE, STAND_IN_SIZE);
    node.setPosition(entity.position[0], entity.position[1] + STAND_IN_SIZE / 2, entity.position[2]);
    node.setEulerAngles(0, entity.yaw, 0);
    root.addChild(node);
  }

  const camera = new Entity("player-camera");
  camera.addComponent("camera", {
    clearColor: new Color(0.13, 0.16, 0.21),
    fov: 85,
    nearClip: 0.05,
    farClip: Math.max(200, Math.max(bounds.x, bounds.z) * 1.5),
  });
  camera.setPosition(
    level.manifest.spawn.position[0],
    level.manifest.spawn.position[1],
    level.manifest.spawn.position[2],
  );
  camera.setEulerAngles(0, level.manifest.spawn.rotationY, 0);
  root.addChild(camera);

  // One directional light, no dynamic shadows: inside the lighting budget and
  // cheap enough that a software-rendered capture is still usable for checks.
  // One shadow-casting light (plan budget: 1-3) plus a shadowless fill.
  const sun = new Entity("sun-light");
  sun.addComponent("light", {
    type: "directional",
    color: new Color(1, 0.93, 0.8),
    intensity: 1.95,
    castShadows: true,
    shadowDistance: 25,
    shadowResolution: 1024,
    shadowBias: 0.05,
    normalOffsetBias: 0.06,
  });
  sun.setEulerAngles(-42, 62, 0);
  root.addChild(sun);

  const fill = new Entity("sky-fill");
  fill.addComponent("light", {
    type: "directional",
    color: new Color(0.55, 0.66, 0.85),
    intensity: 0.35,
    castShadows: false,
  });
  fill.setEulerAngles(-25, 140, 0);
  root.addChild(fill);

  app.scene.ambientLight = new Color(0.56, 0.56, 0.6);
  const fog = app.scene.fog;
  fog.type = FOG_LINEAR;
  fog.color = new Color(0.72, 0.64, 0.52);
  fog.start = Math.min(120, bounds.x / 3);
  fog.end = Math.max(bounds.x, bounds.z) * 0.85;

  return {
    root,
    camera,
    entityCount: level.entities.length,
    environment,
    dispose: () => {
      root.destroy();
      environment.dispose();
      for (const material of standInMaterials) material.destroy();
    },
  };
};
