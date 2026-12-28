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
import { CameraFrame, Color, Entity, SSAOTYPE_LIGHTING, StandardMaterial, TONEMAP_ACES, type Application } from "playcanvas";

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
import { DEFAULT_GROUND_GRID, buildDunes, buildGround, buildLighting, buildSky, groundRelief, horizonColour, type Cut, type GroundSurface } from "./visuals/site.js";
import { buildTerrain, type TerrainAssets, type TerrainHandle } from "./visuals/terrain.js";
import { buildScatter, type ScatterHandle, type ScatterPiece } from "./visuals/scatter.js";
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
  /** Far ground beyond worldBounds, null when no terrain was delivered. */
  readonly terrain: TerrainHandle | null;
  /** Instanced ground debris for the first 50 m, null when none was delivered. */
  readonly scatter: ScatterHandle | null;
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

/** The camp clearing, where the ground is trampled and dusty. */
const CAMP_CENTRE: readonly [number, number] = [-2.5, 12];

/** Dried rain pools on the plateau: cracked mud, a few metres across. */

/** A PBR set adopted onto a copy of the procedural sand material. */
const groundSet = (base: StandardMaterial, maps: StandardMaterial | undefined, tileMetres: number, kind: string): GroundSurface => {
  const material = base.clone();
  adoptMaps(material, maps);
  return { kind, material, tileMetres };
};

const insideCut = (cuts: readonly Cut[], x: number, z: number, margin: number): boolean =>
  cuts.some((cut) => x > cut.x0 - margin && x < cut.x1 + margin && z > cut.z0 - margin && z < cut.z1 + margin);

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
  terrainAssets: TerrainAssets | null = null,
  scatterPieces: readonly ScatterPiece[] = [],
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
    app.scene.ambientLight = new Color(0.072, 0.076, 0.086);
  }
  const materials = createMaterialLibrary(app);
  // A library PBR set replaces the procedural one on the surfaces it belongs
  // to, while the geometry, the tiling and the cut holes stay exactly as they
  // are: the ground is slabs with real holes in it, not a mesh.
  adoptMaps(materials.sand, materialOverrides.ground);
  adoptMaps(materials.sandBox, materialOverrides.ground);
  adoptMaps(materials.sandCut, materialOverrides.cut);
  adoptMaps(materials.sandCutBox, materialOverrides.cut);
  adoptMaps(materials.strata, materialOverrides.cut);

  const structures = level.manifest.structures ?? [];
  const cuts = structures.filter((spec) => spec.kind === "excavation" || spec.kind === "trench").map(cutFor);

  // Four ground sets, one per surface the player crosses: wind-rippled sand
  // over most of the plateau, gravel on the rim apron where the spoil and the
  // feet are, cracked mud in the dried pools, dusty soil in the camp clearing.
  // They share one palette, so a change between them reads as a change of
  // surface rather than a change of colour.
  const groundSets = {
    ripples: { kind: "ripples", material: materials.sand, tileMetres: 1.2 },
    gravel: groundSet(materials.sand, materialOverrides.apron, 1.0, "gravel"),
    mud: groundSet(materials.sand, materialOverrides.mud, 1.5, "mud"),
    dust: groundSet(materials.sand, materialOverrides.dust, 2.0, "dust"),
  } as const;
  // The dry pools are out. A surface chosen per cell cannot follow an ellipse:
  // a 38 m by 18 m pool on an 8 m grid, and on a 2 m grid inside its box, still
  // ends on cell edges, and at a grazing angle a dark flat patch with straight
  // edges reads as a hole in the ground. A dried pool needs its own mesh with
  // its own soft edge, not a material swap in the grid.
  const surfaceAt = (x: number, z: number): GroundSurface => {
    if (Math.hypot(x - CAMP_CENTRE[0], z - CAMP_CENTRE[1]) < 16) return groundSets.dust;
    if (insideCut(cuts, x, z, 6)) return groundSets.gravel;
    return groundSets.ripples;
  };

  const groundCells = level.manifest.environment?.groundCells;
  buildGround(app, root, bounds, cuts, surfaceAt, {
    size: groundCells?.size ?? DEFAULT_GROUND_GRID.size,
    origin: groundCells?.origin ?? DEFAULT_GROUND_GRID.origin,
  });

  // The far ground starts exactly where the plateau ends, so it goes in before
  // anything is placed on the ground and everything can ask it for a height.
  const terrain = terrainAssets === null
    ? null
    : buildTerrain(root, terrainAssets.rings, terrainAssets.fields, {
        material: groundSets.ripples.material,
        tileMetres: groundSets.ripples.tileMetres,
      });
  // Everything that stands on the ground asks this, so the relief has to be in
  // it: a prop placed on the flat plane would float over the ridge or sink into
  // it by up to 35 cm.
  const heightAt = (x: number, z: number): number => {
    if (Math.abs(x) <= bounds.x / 2 && Math.abs(z) <= bounds.z / 2) return groundRelief(x, z, cuts, bounds);
    return terrain === null ? 0 : terrain.heightAt(x, z);
  };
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
      // y comes from the ground, not from the manifest: the plateau is flat at
      // zero but the far ground is real relief, and a prop placed at y = 0 out
      // there floats or sinks.
      loaded.setPosition(
        entity.position[0],
        entity.position[1] + heightAt(entity.position[0], entity.position[2]),
        entity.position[2],
      );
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
    node.setPosition(
      entity.position[0],
      entity.position[1] + heightAt(entity.position[0], entity.position[2]) + STAND_IN_SIZE / 2,
      entity.position[2],
    );
    node.setEulerAngles(0, entity.yaw, 0);
    root.addChild(node);
  }

  const scatter = scatterPieces.length === 0
    ? null
    : buildScatter(app, root, scatterPieces, { heightAt, bounds, camp: CAMP_CENTRE });

  const camera = new Entity("player-camera");
  camera.addComponent("camera", {
    clearColor: horizonColour(),
    fov: 68,
    nearClip: 0.05,
    // The far ground reaches 2 km. A far clip of 1.1 km cut it off and left the
    // sky filling the gap: the horizon showed the skybox, not the terrain, and
    // whatever the sky had below its own horizon read as landscape.
    farClip: Math.max(400, Math.max(bounds.x, bounds.z) * 1.4, 4200),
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
    terrain,
    scatter,
    environment: {
      materials,
      dispose: () => {
        materials.dispose();
        sky?.dispose();
        lighting.dispose();
      },
    },
    dispose: () => {
      scatter?.dispose();
      terrain?.dispose();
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
