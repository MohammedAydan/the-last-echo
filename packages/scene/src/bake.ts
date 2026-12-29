/**
 * The bake: storage form in, runtime form out, deterministically.
 *
 * Three things this does that the runtime used to do on every load, and one thing
 * it deliberately does not:
 *
 * - applies defaults, so `yaw: 0` is a value rather than an absence;
 * - turns references into indices, so the loader has no lookup to perform;
 * - fixes the order, so the same storage form always produces the same bytes;
 * - does **not** precompute gameplay. Support heights, visibility and collision
 *   belong to the libraries that own them, and baking them would freeze a decision
 *   a library should keep.
 */
import { err, issue, joinPath, ok, type ContractIssue, type Result } from "@echo/shared-contracts";
import { migrateStorage } from "@echo/level-loader";
import { packAudioZones } from "./pack/audio-zones.js";
import { packAudioEmitters } from "./pack/audio-emitters.js";
import { packColliders } from "./pack/colliders.js";
import { packEnvironment, packProfileName, packSpawn } from "./pack/header.js";
import { packIdList } from "./pack/id-list.js";
import {
  BAKED_FORMAT_VERSION,
  type BakedEntity,
  type BakedLevel,
  type BakedStructure,
  type BakedWorldBounds,
} from "./types.js";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isVec3 = (value: unknown): value is readonly [number, number, number] =>
  Array.isArray(value) && value.length === 3 && value.every((entry) => typeof entry === "number");

const numberOf = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

/**
 * Every field an entity may carry in the storage form.
 *
 * The schema sets `additionalProperties: false`, so validation has already rejected
 * anything not on this list. That means a key here that the bake does not carry is a
 * field the bake **forgot**, not a field the data invented — which is exactly what
 * happened to `interactionId`: twenty-six entities in Giza had one and the baked
 * form silently had none. The check below is cheap and it catches the whole class.
 */
const ENTITY_FIELDS = new Set([
  "id",
  "asset",
  "position",
  "yaw",
  "pitch",
  "scale",
  "interactive",
  "interactionId",
  "foundation",
]);

const STRUCTURE_FIELDS = new Set(["id", "kind", "position", "size", "yaw", "variant", "model"]);

/** Keys the bake owns. Everything else is carried through in `rest`. */
const PACKED = new Set([
  "entities",
  "structures",
  "audioZones",
  "colliders",
  "audioEmitters",
  "storyTriggers",
  "assetPack",
  "spawn",
  "environment",
  "environmentProfile",
  "lightingProfile",
]);

/**
 * Bakes a level document.
 *
 * Runs the storage migrations first, so a level written by an older build bakes to
 * the same runtime form as one written today. It does not validate: that is a
 * separate step with its own exit code, and a bake must never run on data that
 * failed it.
 */
export const bakeLevel = (raw: unknown): Result<BakedLevel, readonly ContractIssue[]> => {
  const migrated = migrateStorage(raw);
  if (!migrated.ok) return err([migrated.error]);

  const document = migrated.value.data;
  const issues: ContractIssue[] = [];

  const levelId = document.levelId;
  if (typeof levelId !== "string" || levelId.length === 0) {
    issues.push(issue(joinPath("", "levelId"), "bake.missing-level-id", "levelId is required"));
  }

  const worldBounds = document.worldBounds;
  if (!isRecord(worldBounds)) {
    issues.push(issue(joinPath("", "worldBounds"), "bake.missing-bounds", "worldBounds is required"));
  }

  const rawEntities = document.entities;
  if (!Array.isArray(rawEntities)) {
    issues.push(issue(joinPath("", "entities"), "bake.missing-entities", "entities must be an array"));
  }

  const zones = packAudioZones(document.audioZones);
  if (!zones.ok) issues.push(...zones.error);

  const colliders = packColliders(document.colliders);
  if (!colliders.ok) issues.push(...colliders.error);

  const emitters = packAudioEmitters(document.audioEmitters);
  if (!emitters.ok) issues.push(...emitters.error);

  const storyTriggers = packIdList("storyTriggers", document.storyTriggers);
  if (!storyTriggers.ok) issues.push(...storyTriggers.error);

  const assetPack = packIdList("assetPack", document.assetPack);
  if (!assetPack.ok) issues.push(...assetPack.error);

  const spawn = packSpawn(document.spawn);
  if (!spawn.ok) issues.push(...spawn.error);

  const environment = packEnvironment(document.environment);
  if (!environment.ok) issues.push(...environment.error);

  const environmentProfile = packProfileName("environmentProfile", document.environmentProfile);
  if (!environmentProfile.ok) issues.push(...environmentProfile.error);

  const lightingProfile = packProfileName("lightingProfile", document.lightingProfile);
  if (!lightingProfile.ok) issues.push(...lightingProfile.error);

  const rawStructures = document.structures ?? [];
  if (!Array.isArray(rawStructures)) {
    issues.push(
      issue(joinPath("", "structures"), "bake.bad-structures", "structures must be an array when present"),
    );
  }

  if (issues.length > 0) return err(issues);

  const entities = (rawEntities as readonly unknown[]).map((entry, index) => ({ entry, index }));
  const structures = (rawStructures as readonly unknown[]).map((entry, index) => ({ entry, index }));

  // The asset table, built before the entities so their indices can point at it.
  const assetIds = new Set<string>();
  for (const { entry, index } of entities) {
    if (!isRecord(entry)) {
      issues.push(issue(joinPath("entities", index), "bake.bad-entity", "an entity must be an object"));
      continue;
    }
    const asset = entry.asset;
    if (typeof asset !== "string" || asset.length === 0) {
      issues.push(
        issue(joinPath(joinPath("entities", index), "asset"), "bake.missing-asset", "asset is required"),
      );
      continue;
    }
    assetIds.add(asset);
  }
  // Structures can name a model too, and it belongs in the same table: a crate
  // built as a structure and a crate placed as an entity share one asset row.
  for (const { entry } of structures) {
    if (!isRecord(entry)) continue;
    const model = entry.model;
    if (typeof model === "string" && model.length > 0) assetIds.add(model);
  }
  if (issues.length > 0) return err(issues);

  // Sorted, not first-seen: inserting a prop in the middle of a level must not
  // renumber every asset after it and turn a one-line diff into a whole-file one.
  const assets = [...assetIds].sort();
  const assetIndex = new Map(assets.map((id, index) => [id, index]));

  const bakedEntities: BakedEntity[] = [];
  for (const { entry, index } of entities) {
    const entity = entry as Record<string, unknown>;
    const path = joinPath("entities", index);
    const id = entity.id;
    if (typeof id !== "string" || id.length === 0) {
      issues.push(issue(joinPath(path, "id"), "bake.missing-id", "id is required"));
      continue;
    }
    if (!isVec3(entity.position)) {
      issues.push(issue(joinPath(path, "position"), "bake.bad-position", "position must be three numbers"));
      continue;
    }
    for (const key of Object.keys(entity)) {
      if (!ENTITY_FIELDS.has(key)) {
        issues.push(
          issue(
            joinPath(path, key),
            "bake.dropped-field",
            `the storage form carries "${key}" and the bake would drop it`,
          ),
        );
      }
    }
    const interactionId = entity.interactionId;
    if (interactionId !== undefined && typeof interactionId !== "string") {
      issues.push(issue(joinPath(path, "interactionId"), "bake.bad-interaction", "interactionId must be a string"));
      continue;
    }

    // Interactive with no interaction named is not a degraded entity, it is
    // scenery that looks like a prop. Rejected at bake time so it cannot reach a
    // level; the loader repeats the check for files baked by an older bake.
    if (entity.interactive === true && interactionId === undefined) {
      issues.push(
        issue(
          joinPath(path, "interactionId"),
          "bake.unbound-interaction",
          "an interactive entity must name an interactionId",
        ),
      );
      continue;
    }

    // Typed locals, not a spread off `unknown`: a spread of `unknown` widens to
    // `{}` and the artifact stops type-checking at the one place that matters.
    const pitch = typeof entity.pitch === "number" ? entity.pitch : undefined;
    const scale = typeof entity.scale === "number" ? entity.scale : undefined;

    bakedEntities.push({
      id,
      asset: assetIndex.get(entity.asset as string) as number,
      position: [entity.position[0], entity.position[1], entity.position[2]],
      yaw: numberOf(entity.yaw, 0),
      ...(pitch === undefined ? {} : { pitch }),
      ...(scale === undefined ? {} : { scale }),
      interactive: entity.interactive === true,
      // Absent means "not interactable"; an empty string would mean something else.
      ...(interactionId === undefined ? {} : { interactionId }),
      ...(typeof entity.foundation === "string" ? { foundation: entity.foundation } : {}),
    });
  }

  const bakedStructures: BakedStructure[] = [];
  for (const { entry, index } of structures) {
    const structure = entry as Record<string, unknown>;
    const path = joinPath("structures", index);
    const id = structure.id;
    const kind = structure.kind;
    if (typeof id !== "string" || id.length === 0) {
      issues.push(issue(joinPath(path, "id"), "bake.missing-id", "id is required"));
      continue;
    }
    if (typeof kind !== "string" || kind.length === 0) {
      issues.push(issue(joinPath(path, "kind"), "bake.missing-kind", "kind is required"));
      continue;
    }
    if (!isVec3(structure.position) || !isVec3(structure.size)) {
      issues.push(
        issue(joinPath(path, "position"), "bake.bad-geometry", "position and size must be three numbers"),
      );
      continue;
    }
    for (const key of Object.keys(structure)) {
      if (!STRUCTURE_FIELDS.has(key)) {
        issues.push(
          issue(
            joinPath(path, key),
            "bake.dropped-field",
            `the storage form carries "${key}" and the bake would drop it`,
          ),
        );
      }
    }
    const yaw = typeof structure.yaw === "number" ? structure.yaw : undefined;
    const variant = structure.variant;
    if (variant !== undefined && typeof variant !== "string") {
      issues.push(issue(joinPath(path, "variant"), "bake.bad-variant", "variant must be a string"));
      continue;
    }
    const model = structure.model;
    if (model !== undefined && typeof model !== "string") {
      issues.push(issue(joinPath(path, "model"), "bake.bad-model", "model must be an asset id"));
      continue;
    }
    const modelIndex = model === undefined ? undefined : assetIndex.get(model);
    if (model !== undefined && modelIndex === undefined) {
      issues.push(issue(joinPath(path, "model"), "bake.unknown-model", `"${model}" is not in the asset table`));
      continue;
    }
    bakedStructures.push({
      id,
      kind,
      position: [structure.position[0], structure.position[1], structure.position[2]],
      size: [structure.size[0], structure.size[1], structure.size[2]],
      ...(yaw === undefined ? {} : { yaw }),
      ...(variant === undefined ? {} : { variant }),
      ...(modelIndex === undefined ? {} : { model: modelIndex }),
    });
  }

  if (issues.length > 0) return err(issues);

  // Authoring order, like every other collection. The bake sorted these by id for
  // stable diffs, and the round-trip test showed why that cannot hold: the decode
  // has to reproduce the manifest the level was written as, and ResolvedLevel hands
  // that manifest to consumers unchanged. Determinism is the same input giving the
  // same output, which preserving order already gives.

  const rest: Record<string, unknown> = {};
  for (const key of Object.keys(document).sort()) {
    if (key === "entities" || key === "structures" || PACKED.has(key)) continue;
    if (key === "schemaVersion" || key === "levelId" || key === "displayName" || key === "worldBounds") {
      continue;
    }
    rest[key] = document[key];
  }

  const bounds = worldBounds as Record<string, unknown>;

  return ok({
    formatVersion: BAKED_FORMAT_VERSION,
    schemaVersion: document.schemaVersion as number,
    levelId: levelId as string,
    displayName: typeof document.displayName === "string" ? document.displayName : (levelId as string),
    worldBounds: {
      x: numberOf(bounds.x, 0),
      y: numberOf(bounds.y, 0),
      z: numberOf(bounds.z, 0),
    } satisfies BakedWorldBounds,
    assets,
    entities: bakedEntities,
    structures: bakedStructures,
    audioZones: zones.ok ? zones.value : [],
    colliders: colliders.ok ? colliders.value : [],
    audioEmitters: emitters.ok ? emitters.value : [],
    storyTriggers: storyTriggers.ok ? storyTriggers.value : [],
    assetPack: assetPack.ok ? assetPack.value : [],
    spawn: spawn.ok ? spawn.value : { position: [0, 0, 0], rotationY: 0 },
    environment: environment.ok ? environment.value : null,
    environmentProfile: environmentProfile.ok ? environmentProfile.value : null,
    lightingProfile: lightingProfile.ok ? lightingProfile.value : null,
    // Absent, not empty: an empty object is a promise that something goes in it.
    ...(Object.keys(rest).length === 0 ? {} : { rest }),
  });
};

/**
 * The bytes of a baked level. Stable for a given input: two bakes of the same
 * storage form produce identical strings, which is what makes the output diffable
 * and what the determinism test asserts.
 */
export const serializeBakedLevel = (level: BakedLevel): string => `${JSON.stringify(level)}\n`;
