/**
 * Scene construction from a validated level. Phase 0 has no GLB assets yet, so
 * each placed entity is drawn as a stand-in volume of the right size and colour
 * for its namespace. The placement, IDs and camera come from the manifest; only
 * the mesh is provisional.
 */
import { Application, Color, Entity, FOG_LINEAR, StandardMaterial, Vec3 } from "playcanvas";
import type { ResolvedLevel } from "@echo/level-loader";

export interface SceneHandle {
  readonly root: Entity;
  readonly entityCount: number;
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

const makeMaterial = (colour: Color, emissive: boolean): StandardMaterial => {
  const material = new StandardMaterial();
  material.diffuse = colour;
  material.specular = new Color(0.05, 0.05, 0.05);
  material.useMetalness = false;
  if (emissive) {
    material.emissive = new Color(colour.r * 0.35, colour.g * 0.35, colour.b * 0.35);
  }
  material.update();
  return material;
};

export const buildScene = (app: Application, level: ResolvedLevel): SceneHandle => {
  const root = new Entity("level-root");
  app.root.addChild(root);

  const bounds = level.manifest.worldBounds;
  const materials: StandardMaterial[] = [];

  const groundMaterial = makeMaterial(new Color(0.32, 0.28, 0.22), false);
  materials.push(groundMaterial);
  const ground = new Entity("ground");
  ground.addComponent("render", { type: "box", material: groundMaterial });
  ground.setLocalScale(new Vec3(bounds.x, 0.2, bounds.z));
  ground.setPosition(0, -0.1, 0);
  root.addChild(ground);

  for (const entity of level.entities) {
    const namespace = entity.asset.assetId.split(".")[0] ?? "prop";
    const colour = NAMESPACE_COLOURS[namespace] ?? new Color(0.6, 0.6, 0.6);
    const material = makeMaterial(colour, entity.interactive);
    materials.push(material);

    const node = new Entity(`entity:${entity.id}`);
    node.addComponent("render", { type: "box", material });
    node.setLocalScale(new Vec3(STAND_IN_SIZE, STAND_IN_SIZE, STAND_IN_SIZE));
    node.setPosition(entity.position[0], entity.position[1] + STAND_IN_SIZE / 2, entity.position[2]);
    node.setEulerAngles(0, entity.yaw, 0);
    root.addChild(node);
  }

  const camera = new Entity("player-camera");
  camera.addComponent("camera", {
    clearColor: new Color(0.05, 0.06, 0.08),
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

  const sun = new Entity("sun");
  sun.addComponent("light", {
    type: "directional",
    color: new Color(1, 0.95, 0.86),
    intensity: 1.1,
    castShadows: false,
  });
  sun.setEulerAngles(50, -35, 0);
  root.addChild(sun);

  app.scene.ambientLight = new Color(0.3, 0.31, 0.34);
  const fog = app.scene.fog;
  fog.type = FOG_LINEAR;
  fog.color = new Color(0.55, 0.52, 0.46);
  fog.start = Math.min(60, bounds.x / 4);
  fog.end = Math.max(bounds.x, bounds.z) * 0.9;

  return {
    root,
    entityCount: level.entities.length,
    dispose: () => {
      root.destroy();
      for (const material of materials) material.destroy();
    },
  };
};
