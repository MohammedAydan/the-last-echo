/**
 * Per-frame cost probe.
 *
 * The plan for LOD, streaming and effect tiers rests on numbers, so the numbers
 * come first: draw calls, primitives submitted, texture bytes resident on the
 * GPU, asset bytes fetched, and the frame time, recorded every frame and kept in
 * a ring the capture harness reads.
 *
 * This is measurement only. It changes nothing about how the frame is drawn.
 */

/** One frame of cost, as the harness records it. */
export interface FrameCost {
  /** Frames drawn since boot, so a gap in the log is visible. */
  readonly frame: number;
  /**
   * When the frame ended, on the page's own clock.
   *
   * Without an absolute time a slow frame cannot be matched to anything the
   * browser reports separately - a long task, a compile, a garbage collection -
   * and the only explanation left is a guess.
   */
  readonly atMs: number;
  /** Milliseconds between this frame and the previous one. */
  readonly frameTimeMs: number;
  /** Draw calls submitted in the previous frame, all passes. */
  readonly drawCalls: number;
  /** The share of those from the forward pass and from the shadow pass. */
  readonly drawCallsForward: number;
  readonly drawCallsShadow: number;
  /** Triangles, lines and points submitted in the previous frame. */
  readonly primitives: number;
  /**
   * What the renderer was actually asked to do, as close as a production build
   * can say it.
   *
   * The draw calls are exact in every build. The triangles are upper bounds: a
   * walk of the graph cannot know what each camera culls, so both counts are
   * before culling and overstate the passes they describe. The engine's own
   * primitive counter would be exact and is not usable here - PlayCanvas
   * documents it as available only in debug builds and compiles the increments
   * out of the production bundle, so a capture against a release build reads 0
   * whenever it is read, not only when it is read at the wrong moment.
   */
  readonly submitted: {
    /** Draw calls in the forward pass: exact, all builds. */
    readonly drawsForward: number;
    /** Draw calls in the shadow pass: exact, all builds. */
    readonly drawsShadow: number;
    /** Enabled visible triangles: an upper bound on the forward pass, before culling. */
    readonly forwardTriangles: number;
    /** Enabled caster triangles: an upper bound on the shadow pass, before culling. */
    readonly shadowTriangles: number;
    /** The engine's counter, kept so a debug-build capture can prove the bounds bracket the truth. Zero otherwise. */
    readonly engineCount: number;
  };
  /**
   * Bytes of texture resident on the GPU. This is the number that decides
   * whether the scene is affordable: ten 2k material textures is 160 MB before
   * anything is drawn.
   */
  readonly textureBytes: number;
  /** Textures with a GPU size, so a first upload during play is a delta and not a guess. */
  readonly uploadedTextures: number | null;
  /** Shader programs built so far, or null when the engine does not expose them. */
  readonly programs: number | null;
  /**
   * Bytes actually fetched from `assets/runtime/`, from the browser's own
   * resource timing. This is disk and network cost, not VRAM, and it is the
   * number zone streaming is meant to move.
   */
  readonly residentAssetBytes: number;
  /**
   * The same fetch, split so that **shared and per-placement are
   * distinguishable**.
   *
   * One sandbag texture set shared by 86 placed bags should cost its bytes once.
   * If `totalBytes` is far above `uniqueBytes`, the loader is fetching the same
   * file once per placement, and that is a defect in the loader rather than a
   * property of the level. A single summed number cannot tell those apart, which
   * is why this field exists.
   */
  readonly assetBytes: {
    /** Distinct files fetched from the runtime asset tree. */
    readonly uniqueUrls: number;
    /** Resource entries, which is one per fetch - more than `uniqueUrls` means refetching. */
    readonly entries: number;
    /** Bytes if every file is counted once: the cost of the level's assets. */
    readonly uniqueBytes: number;
    /** Bytes across every fetch: the cost the network actually paid. */
    readonly totalBytes: number;
  };
  /**
   * GPU textures by count and by size bucket.
   *
   * A texture cloned per instance shows up here as a large count against one
   * size - 86 entries of the same 1.1 MB, say - while the byte total alone
   * cannot say whether that is 86 different maps or one map held 86 times.
   */
  readonly textures: {
    readonly count: number;
    /** Size in bytes to how many textures have it, largest twelve sizes. */
    readonly bySize: Readonly<Record<string, number>>;
  };
  /** Visible mesh instances per scene group: where the forward draws come from. */
  readonly drawGroups: Record<string, number>;
  /**
   * The same instances attributed to the **asset** they are, so "what does this
   * asset cost" is a lookup instead of a guess.
   *
   * `drawGroups` is keyed by node name - `crate_01`, `trunk_01`, `rocks_02` -
   * and a node name is not an asset id: nothing in a draw count could be traced
   * back to the registry, so every ranking of assets by cost had to be rebuilt
   * from the level file by hand. Both are kept because the node name says where
   * in the scene, and the asset id says what it is.
   *
   * Structures appear as `structure:<id>`: they are built in code, not loaded
   * from the registry, and giving them an asset id would be a fiction.
   */
  readonly drawsByAsset: Record<string, number>;
  /**
   * Everything drawn that could not be attributed to an asset, named rather than
   * dropped. The mapping is total on purpose: an instance is either in
   * `drawsByAsset` or here, and the two together equal what was drawn, so a gap
   * shows up as a named line instead of as a total that quietly does not add up.
   */
  readonly unattributed: readonly { readonly name: string; readonly draws: number }[];
  /** Entities that cast a shadow, grouped by name. */
  readonly shadowCasters: Record<string, number>;
  /**
   * For each caster the size rule kept: the extent it measured and where the
   * measurement came from. A kept caster is a decision, and a decision without
   * its number is an argument.
   */
  readonly casterMeasures: Record<string, { extent: number; source: string; parent: string }> | null;
  /**
   * Casters the size rule cleared that are casting anyway. A non-empty list here
   * means something re-enabled them after the decision, or the decision never
   * reached what draws.
   */
  readonly casterReenabled: string[];
  /**
   * Casters with no size at all: no instance bound and no registry size. They
   * are kept - a guess is worse than a draw - and named here so a fallback that
   * did not reach them cannot hide behind a plausible frame.
   */
  readonly casterUnmeasured: string[];
  /** Enabled triangles per scene group. */
  readonly trianglesByGroup: Record<string, number>;
  /**
   * The player rig's own cost, counted apart from the scene.
   *
   * `?rig=0` came out twenty-three times faster than the same frame with the rig
   * in it, which is not a number geometry explains: removing a character does not
   * remove a second and a half from a frame. These three counters are what the
   * claim has to rest on - how many triangles, how many vertices and how many
   * bones the rig actually submits - so the next table says what the rig is made
   * of instead of asking anyone to believe a delta.
   */
  readonly rigTriangles: number | null;
  readonly rigVertices: number | null;
  readonly rigBones: number | null;
  readonly rigMeshes: number | null;
  /**
   * What the rig is doing when it draws nothing, read from the rig itself.
   *
   * The counters above walk the scene and only count what is enabled, so they can
   * say the rig submits nothing - they cannot say whether it loaded, whether its
   * animation is still ticking or whether the skin is still rebuilt every frame.
   * Those are the costs a loaded rig pays without being drawn, and they are the
   * only ones left once the forward pass is identical with and without it.
   */
  readonly rigApi: Readonly<Record<string, unknown>> | null;
  /**
   * What `?hide=` switched off, counted.
   *
   * The category a switch names is not evidence that the category exists: a
   * substring that matches nothing leaves the frame whole, and the row that hides
   * nothing reads exactly like the row that hides a category and finds it free.
   */
  readonly hidden: { readonly patterns: readonly string[]; readonly entities: number; readonly meshes: number } | null;
  /**
   * Multisample count on the device, or null when the engine does not expose it.
   *
   * A switch that turns antialiasing off has to prove it: the frame it saves is the
   * largest single lever found so far, and a row that reads fast because the flag was
   * ignored is the defect this whole table exists to avoid.
   */
  readonly samples: number | null;
  /** Samples the scene pass itself renders at, which is what a switch changes. */
  readonly frameSamples: number | null;
  /**
   * Whether the scene is growing, read every fiftieth frame.
   *
   * The frame goes from seventy milliseconds to two and a third seconds with the
   * draw counts unchanged and the clipmap rebuilding the same seventeen times. That
   * is not a frame that got expensive, it is a scene that got bigger: entities, mesh
   * instances, materials, textures, listeners, or a heap that filled. Sampled rather
   * than read every frame because it walks the whole graph, and null between samples
   * so a sample can never be mistaken for a frame.
   */
  readonly scene: {
    readonly rootChildren: number;
    readonly meshInstances: number;
    readonly materials: number | null;
    readonly textures: number;
    readonly listeners: number | null;
    readonly heapMB: number | null;
    readonly dtMs: number | null;
  } | null;
  /**
   * How many drawn entities sit at each LOD tier, or null when nothing published
   * a tier map. Null is the honest value: a default of {0: frameCount} is a
   * frame count wearing a tier's name, and it survived in reports for a day.
   */
  readonly tiers: Readonly<Record<string, number>> | null;
  /**
   * Clipmap levels rebuilt since the scene was built, or null when the ground is
   * the slab path. The rebuild is synchronous and runs inside the update
   * handler, so the difference between two frames' counts is what a slow frame
   * spent rebuilding ground. A cumulative count rather than a per-frame delta:
   * the row stays meaningful on its own, and the reader subtracts.
   */
  readonly clipmapRebuilds: number | null;
  /**
   * Tier switches since the scene was built, cumulative, or null when the scene
   * publishes none. A switch is the moment a tier node is enabled, so the
   * difference between two frames is how many the later frame paid for.
   */
  readonly tierSwitches: number | null;
  /**
   * Entities the LOD switch is watching, or null when the scene publishes none.
   * Zero here and zero in the tier map are different findings: the first says
   * nothing ships tiers, the second says the switch is wired and nothing moved.
   */
  readonly lodSubjects: number | null;
  /**
   * Which tier each entity is drawing, by entity id. The histogram above says
   * how many props sit at each tier; this says which ones, so a claim about a
   * named asset ("the rocks are on L1") can be read off the frame instead of
   * inferred from a count.
   */
  readonly tierOf: Readonly<Record<string, number>> | null;
  /**
   * The camera pose this frame was drawn from: `spawn` for the pose the player
   * judges the frame from, `edge` for the preset that sees the whole site, and
   * `unknown` when the scene published nothing.
   *
   * Without it a cost file is two indistinguishable runs. The two poses do not
   * cost the same - the sandbag row alone is 86 forward draws at spawn and one
   * past its merge distance - so a diff between files taken from different
   * poses reads as a regression that never happened.
   */
  readonly camera: string;
  /** Which form the merged sandbag row was drawn in, and how many pieces it took. */
  readonly rowMerge: RowMergeState;
}

/** Which form a merged row was drawn in this frame, as the scene published it. */
export interface RowMergeState {
  /** `near` draws the individual pieces, `merged` the batched form. */
  readonly state: "near" | "merged" | "absent";
  /** Enabled chunks of the batched form: one per material, or one per segment. */
  readonly segments: number;
  /** Enabled pieces of the individual form. */
  readonly pieces: number;
}

/** How many frames the ring keeps. At 60 fps that is ten seconds. */
const RING_SIZE = 600;

interface CostGlobal {
  __ECHO_COST__?: FrameCost;
  __ECHO_COST_LOG__?: FrameCost[];
  /** Filled in by the LOD switch once it exists: entity id to tier. */
  __ECHO_TIER_OF__?: Record<string, number>;
  __ECHO_APP__?: { frameCount: number };
  /** Published by the scene: the pose the frame is drawn from. */
  __ECHO_CAMERA_POSE__?: string;
  /** Published by the row switch: which form the merged rows are drawn in. */
  __ECHO_ROW_MERGE__?: RowMergeState;
}

/** Bytes the browser fetched from the runtime asset tree. */
const fetchedAssetBytes = (): FrameCost["assetBytes"] => {
  const empty = { uniqueUrls: 0, entries: 0, uniqueBytes: 0, totalBytes: 0 };
  if (typeof performance === "undefined" || typeof performance.getEntriesByType !== "function") return empty;
  const byUrl = new Map<string, number>();
  let entries = 0;
  let totalBytes = 0;
  for (const entry of performance.getEntriesByType("resource") as PerformanceResourceTiming[]) {
    if (!entry.name.includes("/assets/runtime/")) continue;
    const bytes = entry.decodedBodySize || entry.transferSize || 0;
    entries += 1;
    totalBytes += bytes;
    // A URL fetched twice contributes two entries; the unique figure takes it once.
    byUrl.set(entry.name, Math.max(byUrl.get(entry.name) ?? 0, bytes));
  }
  let uniqueBytes = 0;
  for (const bytes of byUrl.values()) uniqueBytes += bytes;
  return { uniqueUrls: byUrl.size, entries, uniqueBytes, totalBytes };
};

/** Textures by count and size bucket, so a map held many times is visible as a count. */
const textureProfile = (app: {
  graphicsDevice: { textures?: Iterable<{ gpuSize?: number }> };
}): FrameCost["textures"] => {
  const textures = app.graphicsDevice.textures;
  if (textures === undefined || textures === null) return { count: 0, bySize: {} };
  const sizes = new Map<number, number>();
  let count = 0;
  for (const texture of textures) {
    const bytes = texture.gpuSize ?? 0;
    count += 1;
    sizes.set(bytes, (sizes.get(bytes) ?? 0) + 1);
  }
  const bySize: Record<string, number> = {};
  const ordered = [...sizes.entries()].sort((left, right) => right[0] - left[0]).slice(0, 12);
  for (const [bytes, held] of ordered) bySize[String(bytes)] = held;
  return { count, bySize };
};

/** Bytes of texture currently on the GPU, summed across every registered texture. */
const textureStats = (app: {
  graphicsDevice: { textures?: Iterable<{ gpuSize?: number }> };
}): { bytes: number; uploaded: number; total: number } => {
  const textures = app.graphicsDevice.textures;
  if (textures === undefined || textures === null) return { bytes: 0, uploaded: 0, total: 0 };
  let bytes = 0;
  let uploaded = 0;
  let total = 0;
  for (const texture of textures) {
    total += 1;
    const size = texture.gpuSize ?? 0;
    bytes += size;
    // A texture that has not reached the GPU yet has no size. Counting them is
    // how a first upload during play becomes visible: a texture that arrives
    // while the player is walking is a stall in that frame, and the byte total
    // alone cannot say when it happened.
    if (size > 0) uploaded += 1;
  }
  return { bytes, uploaded, total };
};

/**
 * How many shader programs the device has built, or null when this build of the
 * engine does not expose the library.
 *
 * A program is compiled the first time a material variant draws, which is
 * exactly the moment a player walks into something they have not looked at yet:
 * it costs a stall once and never again, so an average cannot see it and a count
 * of the frames it happened in can.
 */
const programCount = (app: { graphicsDevice: unknown }): number | null => {
  const library = (app.graphicsDevice as { programLib?: { _cache?: unknown; cache?: unknown } }).programLib;
  const cache = library?._cache ?? library?.cache;
  if (!(cache instanceof Map)) return null;
  return cache.size;
};

/** Triangles on every enabled, visible render component under the app root. */
const enabledTriangles = (root: {
  forEach(callback: (node: unknown) => void): void;
}): number => {
  let triangles = 0;
  root.forEach((node) => {
    const entity = node as {
      enabled?: boolean;
      render?: { enabled?: boolean; visible?: boolean; meshInstances?: { mesh: { primitive: { count: number }[] }; visible?: boolean }[] };
    };
    if (entity.enabled === false) return;
    const render = entity.render;
    if (render === undefined || render.enabled === false || render.visible === false) return;
    for (const instance of render.meshInstances ?? []) {
      if (instance.visible === false) continue;
      for (const primitive of instance.mesh.primitive) triangles += Math.floor(primitive.count / 3);
    }
  });
  return triangles;
};

/**
 * Visible mesh instances per group, where a group is the first child under
 * level-root (ground, structures, the placed props). Each visible instance is
 * one draw in the forward pass, so this says which part of the scene the draw
 * calls come from instead of leaving it to a guess.
 */
/** The asset a drawn node belongs to, or null when nothing says. */
const assetKeyOf = (node: { name?: string; asset?: { assetId?: string } }): string | null => {
  const assetId = node.asset?.assetId;
  if (typeof assetId === "string") return assetId;
  const name = typeof node.name === "string" ? node.name : "";
  const props = /^props:(.+)$/.exec(name);
  if (props !== null) return props[1] ?? null;
  const structure = /^structure:(.+)$/.exec(name);
  if (structure !== null) return `structure:${structure[1] ?? ""}`;
  return null;
};

/**
 * Visible mesh instances attributed to assets, with everything unattributable
 * listed by name so the total is accounted for.
 */
const drawsByAsset = (root: { children?: readonly unknown[] }): {
  byAsset: Record<string, number>;
  unattributed: { name: string; draws: number }[];
} => {
  const byAsset: Record<string, number> = {};
  const unattributed: { name: string; draws: number }[] = [];
  interface Node {
    name?: string;
    enabled?: boolean;
    asset?: { assetId?: string };
    children?: Node[];
    render?: { enabled?: boolean; visible?: boolean; meshInstances?: { visible?: boolean }[] };
  }
  const visit = (node: Node, inherited: string | null): void => {
    if (node.enabled === false) return;
    const key = assetKeyOf(node) ?? inherited;
    const render = node.render;
    if (render !== undefined && render.enabled !== false && render.visible !== false) {
      let draws = 0;
      for (const instance of render.meshInstances ?? []) if (instance.visible !== false) draws += 1;
      if (draws > 0) {
        if (key === null) {
          unattributed.push({ name: typeof node.name === "string" && node.name.length > 0 ? node.name : "unnamed", draws });
        } else {
          byAsset[key] = (byAsset[key] ?? 0) + draws;
        }
      }
    }
    for (const child of node.children ?? []) visit(child, key);
  };
  for (const child of (root.children ?? []) as Node[]) visit(child, null);
  return { byAsset, unattributed };
};

/**
 * Triangles on every enabled shadow caster: what the shadow pass has to draw,
 * before its camera culls anything. The draw calls for that pass are exact; this
 * is the triangle side of it, and it is an upper bound by construction.
 */
const casterTriangles = (root: { children?: readonly unknown[] }): number => {
  let triangles = 0;
  interface Node {
    enabled?: boolean;
    children?: Node[];
    render?: { enabled?: boolean; castShadows?: boolean; meshInstances?: { visible?: boolean; mesh: { primitive: { count: number }[] } }[] };
  }
  const visit = (node: Node): void => {
    if (node.enabled === false) return;
    const render = node.render;
    if (render !== undefined && render.enabled !== false && render.castShadows === true) {
      for (const instance of render.meshInstances ?? []) {
        if (instance.visible === false) continue;
        for (const primitive of instance.mesh.primitive) triangles += Math.floor(primitive.count / 3);
      }
    }
    for (const child of node.children ?? []) visit(child);
  };
  for (const child of (root.children ?? []) as Node[]) visit(child);
  return triangles;
};

const meshInstancesByGroup = (root: { children?: readonly unknown[] }): Record<string, number> => {
  const groups: Record<string, number> = {};
  interface Node {
    name?: string;
    enabled?: boolean;
    children?: Node[];
    render?: { enabled?: boolean; visible?: boolean; meshInstances?: { visible?: boolean }[] };
  }
  const visit = (node: Node, group: string): void => {
    if (node.enabled === false) return;
    const name = typeof node.name === "string" ? node.name : "";
    const nextGroup = group === "" ? (name === "level-root" ? "level-root" : "") : group === "level-root" ? name : group;
    const render = node.render;
    if (render !== undefined && render.enabled !== false && render.visible !== false) {
      for (const instance of render.meshInstances ?? []) {
        if (instance.visible === false) continue;
        const key = nextGroup === "" || nextGroup === "level-root" ? "root" : nextGroup;
        groups[key] = (groups[key] ?? 0) + 1;
      }
    }
    for (const child of node.children ?? []) visit(child, nextGroup);
  };
  for (const child of (root.children ?? []) as Node[]) visit(child, "");
  return groups;
};

/**
 * Entities that still cast a shadow after the shadow budget has run, grouped by
 * name, so "which casters are these" is a measurement rather than a guess.
 */
const shadowCasterGroups = (root: { children?: readonly unknown[] }): Record<string, number> => {
  const groups: Record<string, number> = {};
  interface Node {
    name?: string;
    enabled?: boolean;
    children?: Node[];
    render?: { enabled?: boolean; castShadows?: boolean };
  }
  const visit = (node: Node): void => {
    if (node.enabled === false) return;
    const render = node.render;
    if (render !== undefined && render.enabled !== false && render.castShadows === true) {
      const name = typeof node.name === "string" ? node.name : "unnamed";
      const key = name.startsWith("merged:") ? name.split(":").slice(0, 2).join(":") : name.replace(/-\d+$/, "");
      groups[key] = (groups[key] ?? 0) + 1;
    }
    for (const child of node.children ?? []) visit(child);
  };
  for (const child of (root.children ?? []) as Node[]) visit(child);
  return groups;
};

/**
 * Enabled triangles per scene group, the same grouping as the draw counts, so a
 * budget conversation can say "the rocks are 400k of it" instead of "the frame
 * is 800k".
 */
/**
 * What the player rig submits, counted on its own.
 *
 * Walks to the entity named `player-rig` and adds up its render components. Bones
 * come from the skin instance: a rig with forty bones skins every vertex forty
 * matrices' worth of influence, and on a software rasteriser that is a vertex
 * shader cost that does not show up in a triangle count.
 */
const rigStats = (root: { children?: readonly unknown[] }): { triangles: number | null; vertices: number | null; bones: number | null; meshes: number | null } => {
  interface SkinnedInstance {
    visible?: boolean;
    mesh?: {
      primitive?: readonly { count: number }[];
      vertexBuffer?: { numVertices?: number };
    };
    skinInstance?: { bones?: readonly unknown[] };
  }
  interface Node {
    name?: string;
    enabled?: boolean;
    children?: Node[];
    render?: { enabled?: boolean; visible?: boolean; meshInstances?: SkinnedInstance[] };
  }
  let found: Node | null = null;
  const find = (node: Node): void => {
    if (found !== null) return;
    if (node.name === "player-rig") {
      found = node;
      return;
    }
    for (const child of node.children ?? []) find(child);
  };
  find(root as Node);
  if (found === null) return { triangles: null, vertices: null, bones: null, meshes: null };
  let triangles = 0;
  let vertices = 0;
  let bones = 0;
  let meshes = 0;
  const visit = (node: Node): void => {
    if (node.enabled === false) return;
    const render = node.render;
    if (render !== undefined && render.enabled !== false && render.visible !== false) {
      for (const instance of render.meshInstances ?? []) {
        if (instance.visible === false) continue;
        meshes += 1;
        for (const primitive of instance.mesh?.primitive ?? []) triangles += Math.floor(primitive.count / 3);
        vertices += instance.mesh?.vertexBuffer?.numVertices ?? 0;
        bones = Math.max(bones, instance.skinInstance?.bones?.length ?? 0);
      }
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(found);
  return { triangles, vertices, bones, meshes };
};

/**
 * The counters that say whether the scene is growing rather than getting slower.
 *
 * A frame that moves from seventy milliseconds to two and a third seconds while the
 * draw counts and the clipmap rebuild count stay put is not a frame that got
 * expensive. It is a scene that got bigger, or a list that got longer. These are
 * cheap enough to read every fiftieth frame and impossible to reconstruct after the
 * fact: a capture that keeps only the time keeps the symptom and throws away the
 * evidence.
 */
const sceneGrowth = (
  app: { root: unknown; graphicsDevice: { textures?: Iterable<unknown> } },
  dtMs: number | null,
): {
  rootChildren: number;
  meshInstances: number;
  materials: number | null;
  textures: number;
  listeners: number | null;
  heapMB: number | null;
  dtMs: number | null;
} => {
  interface Node {
    children?: Node[];
    render?: { meshInstances?: { material?: unknown }[] };
    _callbacks?: unknown;
  }
  let meshInstances = 0;
  let listeners = 0;
  let sawListeners = false;
  const materials = new Set<unknown>();
  const countHandlers = (callbacks: unknown): number => {
    if (callbacks instanceof Map) {
      let total = 0;
      for (const value of callbacks.values()) total += Array.isArray(value) ? value.length : 0;
      return total;
    }
    if (callbacks !== null && typeof callbacks === "object") {
      let total = 0;
      for (const value of Object.values(callbacks as Record<string, unknown>)) total += Array.isArray(value) ? value.length : 0;
      return total;
    }
    return 0;
  };
  const visit = (node: Node): void => {
    for (const instance of node.render?.meshInstances ?? []) {
      meshInstances += 1;
      if (instance.material !== undefined && instance.material !== null) materials.add(instance.material);
    }
    if (node._callbacks !== undefined) {
      sawListeners = true;
      listeners += countHandlers(node._callbacks);
    }
    for (const child of node.children ?? []) visit(child);
  };
  const root = app.root as Node;
  visit(root);
  const memory = (performance as { memory?: { usedJSHeapSize?: number } }).memory;
  const heap = memory?.usedJSHeapSize;
  const textures = app.graphicsDevice.textures;
  return {
    rootChildren: root.children?.length ?? 0,
    meshInstances,
    materials: materials.size,
    textures: textures === undefined ? 0 : [...textures].length,
    listeners: sawListeners ? listeners : null,
    heapMB: typeof heap === "number" ? Math.round(heap / 104857.6) / 10 : null,
    dtMs,
  };
};

const trianglesByGroup = (root: { children?: readonly unknown[] }): Record<string, number> => {
  const groups: Record<string, number> = {};
  interface Node {
    name?: string;
    enabled?: boolean;
    children?: Node[];
    render?: { enabled?: boolean; visible?: boolean; meshInstances?: { visible?: boolean; mesh: { primitive: { count: number }[] } }[] };
  }
  const visit = (node: Node, group: string): void => {
    if (node.enabled === false) return;
    const name = typeof node.name === "string" ? node.name : "";
    const nextGroup = group === "" ? (name === "level-root" ? "level-root" : "") : group === "level-root" ? name : group;
    const render = node.render;
    if (render !== undefined && render.enabled !== false && render.visible !== false) {
      let triangles = 0;
      for (const instance of render.meshInstances ?? []) {
        if (instance.visible === false) continue;
        for (const primitive of instance.mesh.primitive) triangles += Math.floor(primitive.count / 3);
      }
      if (triangles > 0) {
        const key = nextGroup === "" || nextGroup === "level-root" ? "root" : nextGroup;
        groups[key] = (groups[key] ?? 0) + triangles;
      }
    }
    for (const child of node.children ?? []) visit(child, nextGroup);
  };
  for (const child of (root.children ?? []) as Node[]) visit(child, "");
  return groups;
};

export interface CostProbe {
  /** The frames recorded so far, oldest first. */
  readonly frames: readonly FrameCost[];
  /** Stop recording. */
  stop(): void;
}

/**
 * Records one FrameCost per frame into `window.__ECHO_COST_LOG__` and leaves the
 * latest in `window.__ECHO_COST__`, so a capture tool reads a plain array out of
 * the page rather than scraping a HUD.
 */
export const attachCostProbe = (app: {
  root: { forEach(callback: (node: unknown) => void): void; children?: readonly unknown[] };
  stats: {
    drawCallCount: number;
    primitiveCount: number;
    drawCalls: { forward: number; shadow: number };
  };
  graphicsDevice: { textures?: Iterable<{ gpuSize?: number }> };
  on(event: string, callback: () => void): void;
  off(event: string, callback: () => void): void;
}, options: { readonly enabled?: boolean } = {}): CostProbe => {
  const enabled = options.enabled ?? true;
  const scope = globalThis as unknown as CostGlobal;
  const frames: FrameCost[] = [];
  scope.__ECHO_COST_LOG__ = frames;
  let last = performance.now();
  let frame = 0;
  let warnedNoTierMap = false;
  // The game's own delta, not the frame time. A simulation falling behind and a
  // renderer starving the frame are different problems, and only one of them is
  // fixed by drawing less.
  let gameDtMs: number | null = null;
  (app as unknown as { on?: (event: string, handler: (dt: number) => void) => void }).on?.("update", (dt) => {
    gameDtMs = typeof dt === "number" ? Math.round(dt * 1000 * 10) / 10 : null;
  });

  const onFrameEnd = (): void => {
    // Nothing is measured unless something asked. A frame that records costs
    // four walks of the scene graph, a texture sweep, a resource-timing sweep and
    // a record with six objects in it; attaching this unconditionally charged the
    // player that every frame of every session, including sessions nobody ever
    // read. The capture tool asks with ?capture=1, a person profiling asks with
    // ?cost=1.
    if (!enabled) return;
    const now = performance.now();
    const frameTimeMs = now - last;
    last = now;
    frame += 1;

    const tierOf = scope.__ECHO_TIER_OF__;
    let tiers: Record<string, number> | null = null;
    if (tierOf === undefined) {
      // Fail loudly rather than invent a histogram: a fallback here is how a
      // frame count came to be reported as "every entity is tier 0".
      if (!warnedNoTierMap) {
        warnedNoTierMap = true;
        console.warn("cost: no __ECHO_TIER_OF__ published; tier counts are unknown, not zero");
      }
    } else {
      tiers = {};
      for (const tier of Object.values(tierOf)) tiers[String(tier)] = (tiers[String(tier)] ?? 0) + 1;
    }

    const forwardTriangles = enabledTriangles(app.root);
    const attribution = drawsByAsset(app.root);
    const fetched = fetchedAssetBytes();
    const textures = textureStats(app);
    const rig = rigStats(app.root);
    // The rig's own account of itself, beside the scene walk: one counts what the
    // graph would draw, the other says whether the thing loaded, is ticking and is
    // rebuilding a skin. Two readings that must agree, and a disagreement is the
    // finding.
    const rigApi = ((): Record<string, unknown> | null => {
      const api = (globalThis as { __ECHO_RIG__?: { stats?: () => Record<string, unknown> } }).__ECHO_RIG__;
      if (api?.stats === undefined) return null;
      try {
        return api.stats();
      } catch {
        return null;
      }
    })();
    const cost: FrameCost = {
      frame,
      atMs: Math.round(now),
      frameTimeMs: Math.round(frameTimeMs * 10) / 10,
      drawCalls: app.stats.drawCallCount,
      drawCallsForward: app.stats.drawCalls.forward,
      drawCallsShadow: app.stats.drawCalls.shadow,
      primitives: forwardTriangles,
      submitted: {
        drawsForward: app.stats.drawCalls.forward,
        drawsShadow: app.stats.drawCalls.shadow,
        forwardTriangles,
        shadowTriangles: casterTriangles(app.root),
        engineCount: app.stats.primitiveCount,
      },
      textureBytes: textures.bytes,
      uploadedTextures: textures.uploaded,
      programs: programCount(app),
      // Unchanged in meaning: the sum over fetches, so old and new artifacts
      // stay comparable. The deduped figure is `assetBytes.uniqueBytes`.
      residentAssetBytes: fetched.totalBytes,
      assetBytes: fetched,
      textures: textureProfile(app),
      drawGroups: meshInstancesByGroup(app.root),
      drawsByAsset: attribution.byAsset,
      unattributed: attribution.unattributed,
      shadowCasters: shadowCasterGroups(app.root),
      casterMeasures: (scope as unknown as { __ECHO_CASTER_MEASURES__?: Record<string, { extent: number; source: string; parent: string }> }).__ECHO_CASTER_MEASURES__ ?? null,
      casterReenabled: (() => {
        const cleared = (scope as unknown as { __ECHO_CASTER_CLEARED__?: string[] }).__ECHO_CASTER_CLEARED__ ?? [];
        const casting = shadowCasterGroups(app.root);
        return cleared.filter((name) => (casting[name.replace(/-\d+$/, "")] ?? 0) > 0);
      })(),
      casterUnmeasured: (scope as unknown as { __ECHO_CASTER_UNMEASURED__?: string[] }).__ECHO_CASTER_UNMEASURED__ ?? [],
      trianglesByGroup: trianglesByGroup(app.root),
      rigTriangles: rig.triangles,
      rigVertices: rig.vertices,
      rigBones: rig.bones,
      rigMeshes: rig.meshes,
      rigApi,
      hidden: (globalThis as { __ECHO_HIDDEN__?: { patterns: string[]; entities: number; meshes: number } }).__ECHO_HIDDEN__ ?? null,
      samples: (app.graphicsDevice as { samples?: number }).samples ?? null,
      frameSamples: (globalThis as { __ECHO_FRAME_SAMPLES__?: number }).__ECHO_FRAME_SAMPLES__ ?? null,
      scene: frame % 50 === 0 || frame < 5 ? sceneGrowth(app, gameDtMs) : null,
      tiers,
      clipmapRebuilds: (scope as unknown as { __ECHO_CLIPMAP__?: { readonly rebuildCount: number } }).__ECHO_CLIPMAP__?.rebuildCount ?? null,
      tierSwitches: (scope as unknown as { __ECHO_SWITCH_TIMES__?: readonly number[] }).__ECHO_SWITCH_TIMES__?.length ?? null,
      lodSubjects: (scope as unknown as { __ECHO_LOD_SUBJECTS__?: number }).__ECHO_LOD_SUBJECTS__ ?? null,
      tierOf: tierOf === undefined ? null : { ...tierOf },
      camera: typeof scope.__ECHO_CAMERA_POSE__ === "string" ? scope.__ECHO_CAMERA_POSE__ : "unknown",
      rowMerge: scope.__ECHO_ROW_MERGE__ ?? { state: "absent", segments: 0, pieces: 0 },
    };
    scope.__ECHO_COST__ = cost;
    frames.push(cost);
    if (frames.length > RING_SIZE) frames.shift();
  };

  app.on("frameend", onFrameEnd);
  return {
    frames,
    stop: () => app.off("frameend", onFrameEnd),
  };
};
