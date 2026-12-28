/**
 * Scene construction from a validated level.
 *
 * Order matters: atmosphere and light first (they set the palette everything
 * else sits in), then the plateau with its cuts, then the dig and camp
 * architecture, then placed entities. Entities whose asset is registered and
 * ready load from their GLB; pending assets still render as stand-in volumes so
 * a level can be walked before its content exists without pretending it is
 * there.
 */
import { Color, Entity, StandardMaterial, TONEMAP_ACES, type Application } from "playcanvas";
import type { ResolvedLevel } from "@echo/level-loader";
import type { StructureSpec } from "@echo/shared-contracts";
import { createMaterialLibrary, type MaterialLibrary } from "./visuals/materials.js";
import { buildDunes, buildGround, buildLighting, buildSky, horizonColour, type Cut } from "./visuals/site.js";
import { buildStructures } from "./visuals/structures.js";

export interface SceneEnvironment {
  readonly materials: MaterialLibrary;
  dispose(): void;
}

export interface SceneHandle {
  readonly root: Entity;
  readonly camera: Entity;
  readonly entityCount: number;
  readonly structureNodeCount: number;
  readonly environment: SceneEnvironment;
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

/** Axis-aligned hole in the plateau for a structure that is cut into it. */
const cutFor = (spec: StructureSpec): Cut => {
  const yaw = ((spec.yaw ?? 0) * Math.PI) / 180;
  const halfW = (Math.abs(Math.cos(yaw)) * spec.size[0] + Math.abs(Math.sin(yaw)) * spec.size[2]) / 2;
  const halfD = (Math.abs(Math.sin(yaw)) * spec.size[0] + Math.abs(Math.cos(yaw)) * spec.size[2]) / 2;
  return {
    x0: spec.position[0] - halfW,
    x1: spec.position[0] + halfW,
    z0: spec.position[2] - halfD,
    z1: spec.position[2] + halfD,
  };
};

export const buildScene = (
  app: Application,
  level: ResolvedLevel,
  instances: ReadonlyMap<string, Entity> = new Map(),
): SceneHandle => {
  const root = new Entity("level-root");
  app.root.addChild(root);

  const bounds = level.manifest.worldBounds;
  const materials = createMaterialLibrary(app);
  const sky = buildSky(app, root, bounds);
  const lighting = buildLighting(app, root, bounds);

  const structures = level.manifest.structures ?? [];
  const cuts = structures.filter((spec) => spec.kind === "excavation" || spec.kind === "trench").map(cutFor);
  buildGround(app, root, bounds, cuts, materials.sand);
  buildDunes(root, bounds, materials);
  const structureNodeCount = buildStructures({ app, lib: materials }, root, structures);

  const standInMaterials: StandardMaterial[] = [];

  for (const entity of level.entities) {
    const loaded = instances.get(entity.id);
    if (loaded !== undefined) {
      const scale = entity.scale ?? 1;
      loaded.setPosition(entity.position[0], entity.position[1], entity.position[2]);
      loaded.setEulerAngles(0, entity.yaw, 0);
      loaded.setLocalScale(scale, scale, scale);
      loaded.forEach((node) => {
        const renderable = node as Entity & { render?: { castShadows: boolean; receiveShadows: boolean } };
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
    node.addComponent("render", { type: "box", material, castShadows: true, receiveShadows: true });
    node.setLocalScale(STAND_IN_SIZE, STAND_IN_SIZE, STAND_IN_SIZE);
    node.setPosition(entity.position[0], entity.position[1] + STAND_IN_SIZE / 2, entity.position[2]);
    node.setEulerAngles(0, entity.yaw, 0);
    root.addChild(node);
  }

  const camera = new Entity("player-camera");
  camera.addComponent("camera", {
    clearColor: horizonColour(),
    fov: 68,
    nearClip: 0.05,
    farClip: Math.max(400, Math.max(bounds.x, bounds.z) * 1.4),
    toneMapping: TONEMAP_ACES,
  });
  camera.setPosition(
    level.manifest.spawn.position[0],
    level.manifest.spawn.position[1],
    level.manifest.spawn.position[2],
  );
  camera.setEulerAngles(0, level.manifest.spawn.rotationY, 0);
  root.addChild(camera);

  return {
    root,
    camera,
    entityCount: level.entities.length,
    structureNodeCount,
    environment: {
      materials,
      dispose: () => {
        materials.dispose();
        sky.dispose();
        lighting.dispose();
      },
    },
    dispose: () => {
      root.destroy();
      materials.dispose();
      sky.dispose();
      lighting.dispose();
      for (const material of standInMaterials) material.destroy();
    },
  };
};
