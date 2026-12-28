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
import { BLEND_NORMAL, CameraFrame, Color, Entity, SSAOTYPE_LIGHTING, StandardMaterial, TONEMAP_ACES, type Application } from "playcanvas";

/**
 * `TONEMAP_NONE` from PlayCanvas 2.25.0, where it is declared in the engine's
 * camera component types but not exported from the package entry point, so it
 * cannot be imported. Its numeric value is written once, here, and
 * `tests/unit/tonemap-none.test.ts` fails the day the engine starts exporting
 * it: when that test goes red, import the constant and delete this.
 */
const TONEMAP_NONE_VALUE = 6;
import type { ResolvedLevel } from "@echo/level-loader";
import { detectSoftwareRenderer } from "./bench/collector.js";
import type { StructureSpec } from "@echo/shared-contracts";
import { createMaterialLibrary, type MaterialLibrary } from "./visuals/materials.js";
import { DEFAULT_GROUND_GRID, buildDunes, buildFarGround, buildGround, buildLighting, buildSky, horizonColour, type Cut } from "./visuals/site.js";
import { buildStructures } from "./visuals/structures.js";
import { adoptMaps } from "./visuals/materials.js";
import type { MaterialOverrides, SkyTextures } from "./boot.js";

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
  structureInstances: ReadonlyMap<string, Entity> = new Map(),
  materialOverrides: MaterialOverrides = {},
  skyTextures: SkyTextures | null = null,
): SceneHandle => {
  const root = new Entity("level-root");
  app.root.addChild(root);

  const bounds = level.manifest.worldBounds;
  const lighting = buildLighting(app, root);
  // A real HDR sky replaces the procedural dome, and lights the scene as an
  // environment: that is what gives metal and cloth their reflections and the
  // ground its soft bounce, which no amount of directional light fakes.
  const sky = skyTextures === null ? buildSky(app, root, bounds) : null;
  if (skyTextures !== null) {
    app.scene.skybox = skyTextures.skybox;
    app.scene.envAtlas = skyTextures.atlas;
    const intensity = level.manifest.environment?.skyIntensity ?? 1;
    // The engine bakes the skybox into an 8-bit cubemap, so the HDR's brightest
    // values arrive clipped; dimming the skybox is what brings the dawn gradient
    // back into range without touching the lighting.
    // The sky saturates the tone curve at 0.45: a fifth of the frame above 250
    // of 255. The lead's measurement puts 0.2 at 5.7 percent, and what is left
    // is the sun disc, which is allowed to be the brightest thing in frame.
    app.scene.skyboxIntensity = intensity * 0.2;
    // An environment atlas lights every surface on its own, so the flat ambient
    // term the procedural sky needed would now be a second sky: it washes the
    // sand out and flattens every shadow.
    app.scene.ambientLight = new Color(0.04, 0.042, 0.05);
  }
  const materials = createMaterialLibrary(app);
  // A library PBR set replaces the procedural one on the surfaces it belongs
  // to, while the geometry, the tiling and the cut holes stay exactly as they
  // are: the ground is slabs with real holes in it, not a mesh.
  adoptMaps(materials.sand, materialOverrides.ground);
  adoptMaps(materials.sandBox, materialOverrides.ground);
  adoptMaps(materials.sandCut, materialOverrides.cut, 0.86);
  adoptMaps(materials.sandCutBox, materialOverrides.cut, 0.86);
  adoptMaps(materials.strata, materialOverrides.cut, 0.8);
  // The face keeps more of its albedo than the ground does: it is stone in
  // shadow for most of the day, and the occlusion baked into it already
  // carries the depth.
  adoptMaps(materials.limestone, materialOverrides.stone, 4.0);
  // Cloth, timber, steel and rope are lit by the sky as much as by the sun, so
  // their albedo comes down less than the sand's or a tent goes to silhouette.
  adoptMaps(materials.canvas, materialOverrides.canvas, 0.86);
  adoptMaps(materials.tarp, materialOverrides.tarp, 0.86);
  adoptMaps(materials.timber, materialOverrides.timber, 0.84);
  adoptMaps(materials.steel, materialOverrides.steel, 0.9);
  // The floor's second pass rides on the same material slots the ground uses,
  // at 40 per cent, so the two scans never tile in step.
  adoptMaps(materials.groundSecond, materialOverrides.groundSecond, 0.86);
  materials.groundSecond.opacity = 0.4;
  materials.groundSecond.blendType = BLEND_NORMAL;
  materials.groundSecond.depthWrite = false;
  materials.groundSecond.update();
  adoptMaps(materials.rope, materialOverrides.rope, 0.86);

  const structures = level.manifest.structures ?? [];
  const cuts = structures.filter((spec) => spec.kind === "excavation" || spec.kind === "trench").map(cutFor);
  const groundCells = level.manifest.environment?.groundCells;
  buildFarGround(root, bounds, materials.sand);
  buildGround(app, root, bounds, cuts, materials.sand, {
    size: groundCells?.size ?? DEFAULT_GROUND_GRID.size,
    origin: groundCells?.origin ?? DEFAULT_GROUND_GRID.origin,
  });
  // The haze dunes exist to hide the join between a procedural gradient and the
  // ground. With a real sky the horizon is the sky's own, and the unlit dunes
  // read as white lens shapes lying along it, so they stay out of the scene.
  if (skyTextures === null) buildDunes(root, bounds, materials);
  const structureNodeCount = buildStructures({ app, lib: materials }, root, structures, structureInstances);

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

  // Post-processing belongs to the camera, not the scene. SSAO gives the
  // contact darkening that puts a crate on the ground instead of near it,
  // bloom lets sun-facing metal and the lamp heads glow, TAA takes the stair
  // step off every edge, and ACES rolls highlights off instead of clipping
  // them to white.
  const cameraComponent = camera.camera;
  // A camera frame only renders when the camera asks for its pass, and the
  // effects only apply after update(). Without both, this is an object that
  // does nothing and is destroyed at shutdown.
  // Post-processing is off on a software rasteriser: the capture tools run
  // there, they must still draw, and their frame times say nothing about the
  // target GPU either way.
  const gl = (app.graphicsDevice as unknown as { gl?: WebGL2RenderingContext }).gl;
  const debugInfo = gl?.getExtension("WEBGL_debug_renderer_info") as
    | { UNMASKED_RENDERER_WEBGL: number }
    | null
    | undefined;
  const rendererName = gl === undefined ? "" : String(gl.getParameter(debugInfo?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER));
  // ?post=1 forces the effects on even on a software rasteriser, so a capture
  // can show them; it is slower and it is still not a hardware measurement.
  const forced = new URLSearchParams(window.location.search).get("post") === "1";
  const softwareRenderer = detectSoftwareRenderer(rendererName) !== null && !forced;
  const frame = cameraComponent === undefined || softwareRenderer ? null : new CameraFrame(app, cameraComponent);
  if (frame !== null && cameraComponent !== undefined) {
    // The frame tonemaps in its own pass, so the camera hands it linear light.
    // With both set to ACES the highlights were squeezed twice and the sky
    // landed above 250 on a fifth of the frame.
    cameraComponent.toneMapping = TONEMAP_NONE_VALUE;
    frame.rendering.toneMapping = TONEMAP_ACES;
    // SSAO reconstructs depth, so the frame has to keep a depth map.
    frame.rendering.sceneDepthMap = true;
    frame.ssao.enabled = true;
    frame.ssao.type = SSAOTYPE_LIGHTING;
    frame.ssao.radius = 1.6;
    frame.ssao.samples = 16;
    frame.bloom.enabled = true;
    frame.bloom.intensity = 0.05;
    frame.bloom.blurLevel = 8;
    frame.taa.enabled = true;
    frame.update();
    cameraComponent.framePasses = [frame.createRenderPass()];
  }

  return {
    root,
    camera,
    entityCount: level.entities.length,
    structureNodeCount,
    environment: {
      materials,
      dispose: () => {
        materials.dispose();
        sky?.dispose();
        lighting.dispose();
      },
    },
    dispose: () => {
      root.destroy();
      if (frame !== null && cameraComponent !== undefined) cameraComponent.framePasses = [];
      frame?.destroy();
      materials.dispose();
      sky?.dispose();
      lighting.dispose();
      for (const material of standInMaterials) material.destroy();
    },
  };
};
