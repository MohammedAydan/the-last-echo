/**
 * Two-stage level validation.
 *
 * Stage 1 (schema): shape, types, ID formats, conditional fields.
 * Stage 2 (semantics): every reference resolves and every placement is inside
 * the play area. Plan section 5.4 requires the loader to reject a manifest that
 * names an unknown asset, places an entity outside the bounds, or fires an
 * unregistered story trigger.
 */
import {
  AUDIO_EVENT_IDS,
  isAmbienceProfileId,
  issue,
  type AssetRegistry,
  type AssetId,
  type ContractIssue,
  type EntityId,
  type LevelManifest,
  type Result,
} from "@echo/shared-contracts";
import { ok, err } from "@echo/shared-contracts";
import { validateAgainstSchema } from "./schema-registry.js";
import { AssetResolver, type ResolvedAsset } from "./asset-resolver.js";

export interface LevelValidationContext {
  readonly registry: AssetRegistry;
  /**
   * Asset ids the caller builds in code. They have no registry entry and no
   * file, and they validate as ready; see `AssetResolver`. Omitted means none.
   */
  readonly generatedAssets?: readonly AssetId[];
  readonly knownStoryTriggers: ReadonlySet<string>;
  readonly knownInteractions: ReadonlySet<string>;
  /** True for release builds: pending assets are a hard failure. */
  readonly requireReadyAssets?: boolean;
}

export interface ResolvedEntity {
  readonly id: EntityId;
  readonly asset: ResolvedAsset;
  readonly position: readonly [number, number, number];
  readonly yaw: number;
  /** Lean about the entity's own X axis, in degrees; absent means upright. */
  readonly pitch?: number;
  readonly scale: number;
  readonly interactive: boolean;
  readonly interactionId?: string;
}

export interface ResolvedLevel {
  readonly manifest: LevelManifest;
  readonly entities: readonly ResolvedEntity[];
  readonly warnings: readonly ContractIssue[];
}

const halfExtentCheck = (
  position: readonly [number, number, number],
  bounds: LevelManifest["worldBounds"],
  path: string,
): ContractIssue | null => {
  const limits: readonly [number, number, number] = [bounds.x / 2, bounds.y / 2, bounds.z / 2];
  const axes: readonly ["x", "y", "z"] = ["x", "y", "z"];
  for (let axis = 0; axis < 3; axis += 1) {
    const value = position[axis] as number;
    const limit = limits[axis] as number;
    if (Math.abs(value) > limit) {
      return issue(
        path,
        "level.out_of_bounds",
        `${axes[axis]}=${value} is outside the play area (limit ±${limit} from the origin)`,
      );
    }
  }
  return null;
};

export const validateLevelManifest = (raw: unknown): Result<LevelManifest, readonly ContractIssue[]> => {
  const schemaIssues = validateAgainstSchema("levelManifest", raw);
  if (schemaIssues.length > 0) return err(schemaIssues);
  return ok(raw as LevelManifest);
};

export const checkLevelSemantics = (
  manifest: LevelManifest,
  context: LevelValidationContext,
): readonly ContractIssue[] => {
  const problems: ContractIssue[] = [];
  const resolver = new AssetResolver(context.registry, context.generatedAssets);

  for (const duplicate of resolver.duplicates) {
    problems.push(issue("", "registry.duplicate_asset", `asset "${duplicate}" is registered more than once`));
  }

  const entityIds = new Set<string>();
  const zoneIds = new Set<string>();

  manifest.entities.forEach((entity, index) => {
    const base = `entities[${index}]`;
    if (entityIds.has(entity.id)) {
      problems.push(issue(`${base}.id`, "level.duplicate_entity", `entity id "${entity.id}" is used more than once`));
    }
    entityIds.add(entity.id);

    const outOfBounds = halfExtentCheck(entity.position, manifest.worldBounds, `${base}.position`);
    if (outOfBounds !== null) problems.push(outOfBounds);

    const resolved = resolver.resolve(entity.asset as AssetId, {
      ...(context.requireReadyAssets === undefined ? {} : { requireReady: context.requireReadyAssets }),
    });
    if (!resolved.ok) problems.push({ ...resolved.error, path: `${base}.asset` });

    if (entity.interactive && entity.interactionId !== undefined && !context.knownInteractions.has(entity.interactionId)) {
      problems.push(
        issue(`${base}.interactionId`, "level.unknown_interaction", `interaction "${entity.interactionId}" has no registered handler`),
      );
    }
  });

  manifest.audioZones.forEach((zone, index) => {
    const base = `audioZones[${index}]`;
    if (zoneIds.has(zone.id)) {
      problems.push(issue(`${base}.id`, "level.duplicate_zone", `audio zone id "${zone.id}" is used more than once`));
    }
    zoneIds.add(zone.id);
    if (zone.bounds.some((value) => value <= 0)) {
      problems.push(issue(`${base}.bounds`, "level.invalid_zone", "audio zone bounds must all be positive"));
    }
    if (!isAmbienceProfileId(zone.profile)) {
      problems.push(
        issue(`${base}.profile`, "level.unknown_audio_profile", `ambience profile "${zone.profile}" is not a known profile`),
      );
    }
    if (zone.position !== undefined) {
      const outOfBounds = halfExtentCheck(zone.position, manifest.worldBounds, `${base}.position`);
      if (outOfBounds !== null) problems.push(outOfBounds);
    }
  });

  const emitterIds = new Set<string>();
  (manifest.audioEmitters ?? []).forEach((emitter, index) => {
    const base = `audioEmitters[${index}]`;
    if (emitterIds.has(emitter.id)) {
      problems.push(issue(`${base}.id`, "level.duplicate_emitter", `audio emitter id "${emitter.id}" is used more than once`));
    }
    emitterIds.add(emitter.id);
    if (!AUDIO_EVENT_IDS.has(emitter.event)) {
      problems.push(
        issue(`${base}.event`, "level.unknown_audio_event", `audio event "${emitter.event}" is not in the audio catalog`),
      );
    }
    const outOfBounds = halfExtentCheck(emitter.position, manifest.worldBounds, `${base}.position`);
    if (outOfBounds !== null) problems.push(outOfBounds);
  });

  const colliderIds = new Set<string>();
  (manifest.colliders ?? []).forEach((collider, index) => {
    const base = `colliders[${index}]`;
    if (colliderIds.has(collider.id)) {
      problems.push(issue(`${base}.id`, "level.duplicate_collider", `collider id "${collider.id}" is used more than once`));
    }
    colliderIds.add(collider.id);
    for (let axis = 0; axis < 3; axis += 1) {
      if ((collider.min[axis] as number) >= (collider.max[axis] as number)) {
        problems.push(issue(`${base}.min`, "level.invalid_collider", "collider min must be below max on every axis"));
        break;
      }
    }
    const centre: [number, number, number] = [
      (collider.min[0] + collider.max[0]) / 2,
      (collider.min[1] + collider.max[1]) / 2,
      (collider.min[2] + collider.max[2]) / 2,
    ];
    const outOfBounds = halfExtentCheck(centre, manifest.worldBounds, `${base}.min`);
    if (outOfBounds !== null) problems.push(outOfBounds);
  });

  const structureIds = new Set<string>();
  (manifest.structures ?? []).forEach((structure, index) => {
    const base = `structures[${index}]`;
    if (structureIds.has(structure.id)) {
      problems.push(issue(`${base}.id`, "level.duplicate_structure", `structure id "${structure.id}" is used more than once`));
    }
    structureIds.add(structure.id);
    const outOfBounds = halfExtentCheck(structure.position, manifest.worldBounds, `${base}.position`);
    if (outOfBounds !== null) problems.push(outOfBounds);

    // A structure may name a model to stand in for the procedural builder. The
    // registry is the only source of truth for what that id means, so an id
    // that is missing, not ready, or not a model fails here rather than at load
    // time with a blank space where a crate should be.
    if (structure.model !== undefined) {
      const entry = context.registry.assets.find((candidate) => candidate.assetId === structure.model);
      if (entry === undefined) {
        problems.push(
          issue(`${base}.model`, "level.structure_model_unknown", `structure model "${structure.model}" is not in the asset registry`),
        );
      } else if (entry.status !== "ready") {
        problems.push(
          issue(`${base}.model`, "level.structure_model_not_ready", `structure model "${structure.model}" is "${entry.status}", not "ready"`),
        );
      } else if (entry.kind !== "prop" && entry.kind !== "env" && entry.kind !== "char") {
        problems.push(
          issue(`${base}.model`, "level.structure_model_kind", `structure model "${structure.model}" is a "${entry.kind}", not a model`),
        );
      }
    }
  });

  // The environment is a reference like any other: a sky id has to resolve, and
  // it has to be a sky. A level that names a boulder as its sky is a mistake,
  // not a fallback.
  const environment = manifest.environment;
  if (environment !== undefined && environment.skyAsset !== null) {
    const resolved = resolver.resolve(environment.skyAsset as AssetId, {
      ...(context.requireReadyAssets === undefined ? {} : { requireReady: context.requireReadyAssets }),
    });
    if (!resolved.ok) {
      problems.push({ ...resolved.error, path: "environment.skyAsset" });
    } else if (resolved.value.kind !== "sky") {
      problems.push(
        issue(
          "environment.skyAsset",
          "level.environment_not_sky",
          `"${environment.skyAsset}" is a ${resolved.value.kind} asset, not a sky`,
        ),
      );
    }
  }

  const spawnProblem = halfExtentCheck(manifest.spawn.position, manifest.worldBounds, "spawn.position");
  if (spawnProblem !== null) problems.push(spawnProblem);

  manifest.storyTriggers.forEach((trigger, index) => {
    if (!context.knownStoryTriggers.has(trigger)) {
      problems.push(
        issue(`storyTriggers[${index}]`, "level.unknown_trigger", `story trigger "${trigger}" is not registered in narrative data`),
      );
    }
  });

  return problems;
};

export const resolveLevel = (
  manifest: LevelManifest,
  context: LevelValidationContext,
): Result<ResolvedLevel, readonly ContractIssue[]> => {
  const problems = checkLevelSemantics(manifest, context);
  if (problems.length > 0) return err(problems);

  const resolver = new AssetResolver(context.registry, context.generatedAssets);
  const entities: ResolvedEntity[] = [];
  for (const entity of manifest.entities) {
    const resolved = resolver.resolve(entity.asset as AssetId);
    if (!resolved.ok) return err([resolved.error]);
    entities.push({
      id: entity.id,
      asset: resolved.value,
      position: entity.position,
      yaw: entity.yaw,
      ...(entity.pitch === undefined ? {} : { pitch: entity.pitch }),
      scale: entity.scale ?? 1,
      interactive: entity.interactive,
      ...(entity.interactionId === undefined ? {} : { interactionId: entity.interactionId }),
    });
  }

  const warnings: ContractIssue[] = [];
  for (const entry of resolver.list()) {
    if (entry.status === "pending") {
      warnings.push(issue("registry", "registry.pending_asset", `asset "${entry.assetId}" is pending and will not ship`));
    }
  }

  return ok({ manifest, entities, warnings });
};

export interface LoadLevelResult {
  readonly level: ResolvedLevel;
  readonly warnings: readonly ContractIssue[];
}

export const loadLevel = (
  raw: unknown,
  context: LevelValidationContext,
): Result<LoadLevelResult, readonly ContractIssue[]> => {
  const validated = validateLevelManifest(raw);
  if (!validated.ok) return validated;
  const resolved = resolveLevel(validated.value, context);
  if (!resolved.ok) return resolved;
  return ok({ level: resolved.value, warnings: resolved.value.warnings });
};
