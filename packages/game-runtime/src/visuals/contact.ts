/**
 * Contact darkening, drawn into the scene rather than added in post.
 *
 * An object that meets the ground on a hard line reads as pasted on, and the
 * owner's complaint is exactly that: objects look wrong and out of place. The
 * renderer has SSAO for this, but the post frame is switched off on a software
 * rasteriser, which is the only place frames come from, so every frame the work
 * is judged by has no contact darkening at all and the one effect that would fix
 * it is invisible in the evidence.
 *
 * This is the cheap version that survives any renderer: a soft dark patch of
 * ground under each piece, sized to its footprint, faded out at the rim, drawn a
 * few millimetres above the ground with no depth write. It is not a shadow (it
 * does not care where the sun is), and that is the point: it is the dark a
 * surface takes where another surface meets it, which is what the eye reads as
 * contact.
 *
 * Every patch in the scene is one mesh: the falloff lives in the vertex colour's
 * alpha channel, so a hundred props cost one draw call and no texture.
 */
import { BoundingBox, Color, Entity, type Application, type StandardMaterial } from "playcanvas";
import { meshEntity } from "./mesh.js";

/**
 * How big and how dark a contact patch is.
 *
 * Sized from the piece's footprint and softened by how far it sits off the
 * ground: a crate resting on sand gets a tight dark line, a basket propped on a
 * stone gets a wider, fainter one. The numbers are ratios, not metres, so they
 * hold for a 30 cm basket and a 4 m tent.
 */
export interface ContactPatch {
  /** Half the patch's width, metres, along the piece's own x. */
  readonly halfWidth: number;
  /** Half the patch's depth, metres, along the piece's own z. */
  readonly halfDepth: number;
  /** The patch's own darkness, multiplied by the material's opacity. */
  readonly strength: number;
}

/**
 * A piece resting on the ground gets a patch 1.18 times its half-width, dark to
 * a third of that and faded by the rim. A piece lifted off the ground gets a
 * wider and fainter patch, because a gap lets light under it: every 10 cm of
 * lift costs a fifth of the darkness and adds a fifth of the width.
 */
export const contactPatchFor = (halfWidth: number, halfDepth: number, liftMetres = 0): ContactPatch => {
  const lift = Math.max(0, liftMetres);
  // Elliptical, not round: a plank's contact is a line, and a disc under it is
  // a dark circle in the open sand at both ends. The margin is 1.45, not the
  // 1.15 that looks right, because an ellipse has to reach the rectangle's
  // corners: at 1.15 they land at 1.51 of its radius, outside the patch
  // altogether, so the piece would sit on a dark ring with four lit corners.
  // At 1.45 the corners are at 0.95 and inside it.
  return {
    halfWidth: Math.max(0.05, halfWidth) * 1.45 * (1 + lift * 2),
    halfDepth: Math.max(0.05, halfDepth) * 1.45 * (1 + lift * 2),
    strength: Math.max(0.3, 1 - lift * 2),
  };
};

const SEGMENTS = 20;
/**
 * Fully dark out to 0.8 of the radius, then the fade's two stops, then nothing
 * at the rim.
 *
 * The 0.8 is not a taste: the footprint's own corners sit at 0.69 of the
 * radius, so everything inside them has to be fully dark or the corners of a
 * crate sit on lit sand. It was 0.7, which is inside the corners, and a frame
 * measured against the sand around 67 props showed the dark reaching the piece
 * and stopping short of its edge.
 */
const RINGS = [0, 0.8, 0.93, 1] as const;
const ALPHAS = [1, 1, 0.45, 0] as const;

/**
 * How far above the surface a patch is drawn, metres.
 *
 * The patch is coplanar with the ground by construction - both are placed at
 * the height the piece rests at - and two coplanar surfaces fight for the depth
 * buffer. Four millimetres is under a pixel at any distance the contact is read
 * from and over the depth precision at the far clip.
 */
export const PATCH_LIFT = 0.004;

/**
 * Collects the patches for a whole scene and builds them as a single mesh.
 *
 * Building them one entity at a time would be one draw per prop, which for the
 * eighty-six sandbags alone is more than the rest of the scene together. The
 * falloff is per-vertex alpha, so all of it can share one buffer and one
 * material.
 */
export class ContactPatches {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  private readonly indices: number[] = [];
  private readonly colors: number[] = [];
  /** Grid keys of the patches already placed, so a pile cannot stack them. */
  private readonly placed = new Set<string>();
  private count = 0;

  /**
   * Adds one patch, centred at `centre` and lying flat at that height.
   *
   * The y is the patch's own, not the ground's: the caller samples the ground at
   * the footprint, so a patch on the pit floor does not land on the plateau
   * above it.
   */
  add(centre: readonly [number, number, number], patch: ContactPatch, yawDegrees = 0): void {
    const base = this.positions.length / 3;
    // The ellipse turns with the piece: a crate set at 30 degrees has its
    // contact patch at 30 degrees too, not a circle that hides the mismatch.
    const yaw = (yawDegrees * Math.PI) / 180;
    const right: readonly [number, number] = [Math.cos(yaw), -Math.sin(yaw)];
    const forward: readonly [number, number] = [Math.sin(yaw), Math.cos(yaw)];
    for (let ring = 0; ring < RINGS.length; ring += 1) {
      const reach = RINGS[ring]!;
      const alpha = ALPHAS[ring]! * patch.strength;
      for (let segment = 0; segment <= SEGMENTS; segment += 1) {
        const angle = (segment / SEGMENTS) * Math.PI * 2;
        const u = Math.cos(angle) * patch.halfWidth * reach;
        const v = Math.sin(angle) * patch.halfDepth * reach;
        this.positions.push(
          centre[0] + right[0] * u + forward[0] * v,
          centre[1] + PATCH_LIFT,
          centre[2] + right[1] * u + forward[1] * v,
        );
        this.normals.push(0, 1, 0);
        this.uvs.push(0.5 + (u / (patch.halfWidth * 2)) * 0.5, 0.5 + (v / (patch.halfDepth * 2)) * 0.5);
        // The multiplier, not a shade to blend: see contactPatchMaterial. 1 is no
        // darkening and CONTACT_DEPTH is a fully dark contact, so the same ring
        // profile that used to fade an alpha now fades a multiplication.
        const multiplier = 1 - alpha * CONTACT_DEPTH;
        this.colors.push(multiplier, multiplier, multiplier, 1);
      }
    }
    for (let ring = 0; ring < RINGS.length - 1; ring += 1) {
      for (let segment = 0; segment < SEGMENTS; segment += 1) {
        const a = base + ring * (SEGMENTS + 1) + segment;
        const b = a + 1;
        const c = a + SEGMENTS + 1;
        const d = c + 1;
        // Wound so the face points up: the material draws both sides, but a
        // downward normal would light the patch from underneath.
        // Anticlockwise from above, so the patch's normal points at the sky.
        // The material is unlit and draws both sides, so this changes nothing
        // on screen; it stops the next reader inheriting a face that points
        // into the ground.
        this.indices.push(a, b, c, b, d, c);
      }
    }
    this.count += 1;
  }

  get size(): number {
    return this.count;
  }

  /**
   * The merged geometry, for the tests that hold the patch's numbers still.
   *
   * Copies, not the live arrays: a reader that wrote into these would be
   * editing the mesh the scene is about to draw.
   */
  get vertices(): { readonly positions: readonly number[]; readonly colors: readonly number[] } {
    return { positions: [...this.positions], colors: [...this.colors] };
  }

  /**
   * Adds a patch under every piece in a built group that actually touches the
   * ground.
   *
   * The structures are built in code, so there is no manifest footprint to read:
   * the footprint has to come from the geometry the builder drew. Each render
   * node's own mesh box, transformed into the world, gives the piece's real
   * extent and its real height, and the piece only earns a patch if its bottom
   * is within `touch` of the ground under it. That one rule is what keeps the
   * ropes, braces and lamp heads out of it: they are not touching anything.
   *
   * The spacing guard matters as much: twenty rubble boxes piled in one place
   * would otherwise stack twenty patches and blend the sand to black. A piece
   * whose centre lands within `spacing` of a patch already placed is skipped.
   */
  addFromGroup(
    group: Entity,
    heightAt: (x: number, z: number) => number,
    options: { touch?: number; minHalf?: number; spacing?: number } = {},
  ): number {
    const touch = options.touch ?? 0.14;
    const minHalf = options.minHalf ?? 0.035;
    const spacing = options.spacing ?? 0.4;
    const placed = this.placed;
    let added = 0;
    group.syncHierarchy();
    group.forEach((node) => {
      const render = (node as Entity & { render?: { meshInstances: readonly { mesh?: { aabb?: BoundingBox } }[] } }).render;
      for (const instance of render?.meshInstances ?? []) {
        const local = instance.mesh?.aabb;
        if (local === undefined) continue;
        const world = new BoundingBox();
        world.setFromTransformedAabb(local, node.getWorldTransform());
        const halfWidth = (world.halfExtents.x ?? 0);
        const halfDepth = (world.halfExtents.z ?? 0);
        if (halfWidth < minHalf || halfDepth < minHalf) continue;
        // A broad, flat piece is a surface, not an object standing on one: the
        // pit floor and the plateau slabs are metres across, and a patch sized
        // to them would darken the whole floor instead of a contact. A wall is
        // not excluded by this, because a wall's footprint is long and thin.
        if (halfWidth * halfDepth > 6 || halfWidth > 8 || halfDepth > 8) continue;
        const centreX = world.center.x;
        const centreZ = world.center.z;
        const ground = heightAt(centreX, centreZ);
        const bottom = world.center.y - (world.halfExtents.y ?? 0);
        // Touching, not floating and not buried inside a wall.
        if (bottom - ground > touch || ground - bottom > 0.5) continue;
        const key = `${Math.round(centreX / spacing)}:${Math.round(centreZ / spacing)}`;
        if (placed.has(key)) continue;
        placed.add(key);
        this.add([centreX, ground, centreZ], contactPatchFor(halfWidth, halfDepth));
        added += 1;
      }
    });
    return added;
  }

  /** Builds the one mesh. A scene with no patches gets no mesh and no draw. */
  flush(app: Application, root: Entity, material: StandardMaterial, name = "contact-patches"): Entity | null {
    if (this.count === 0) return null;
    const node = meshEntity(
      app,
      root,
      name,
      {
        positions: this.positions,
        normals: this.normals,
        uvs: this.uvs,
        indices: this.indices,
        colors: this.colors,
        colorComponents: 4,
      },
      material,
    );
    const render = (node as unknown as { render?: { castShadows: boolean; receiveShadows: boolean } }).render;
    if (render !== undefined) {
      render.castShadows = false;
      render.receiveShadows = false;
    }
    return node;
  }
}

/**
 * The material the patches are drawn with: unlit, blended, no depth write, no
 * culling.
 *
 * Unlit because the patch is a fixed darkening, not a surface: lighting it would
 * make the contact shadow move with the sun, which no contact shadow does. No
 * depth write because the patch must not occlude what it sits under. No culling
 * because a patch on a slope tips and would otherwise vanish from one side.
 */
/**
 * How much of the surface's own light a contact shadow takes away at its darkest.
 *
 * 0.32 of the value gone reads as a contact shadow; at 0.6 it reads as a hole in the
 * ground. It is the depth of a multiplication, which is the whole change: a shadow is
 * the light not arriving, so it has to scale with however much light there is.
 *
 * It was 0.32, which is one third off and only in the middle of a patch that
 * fades to nothing at 1.45 of the footprint: against bright sand the lit band
 * under a piece was 28% down at its darkest pixel and the rest of the patch was
 * above that, so the eye read a lit gap under a piece that had a patch. 0.45
 * takes the contact line to 55% of the sand's light, which is where the frames
 * stop showing a gap.
 */
const CONTACT_DEPTH = 0.45;

/**
 * A contact shadow that multiplies the ground rather than blending a grey over it.
 *
 * It used to be an unlit near-black patch blended at 0.32, and the frames showed
 * exactly what that produces: a flat grey puddle sitting on the sand like a decal. An
 * unlit blend gives a fixed darkening that does not change when the light does, so it
 * cannot match a lit surface's falloff - and the proof was in the capture, where the
 * exposure moved from 125.7 to 100.6 and the puddles did not move with it.
 *
 * Multiplying is the correct operation, because a shadow is light that did not
 * arrive: the patch writes a multiplier into the vertex colour's rgb (1 at the rim,
 * 1 - CONTACT_DEPTH at the centre) and the blend multiplies it into whatever the
 * ground has already been lit to. The darkening then scales with the sun, the
 * exposure and the surface's own albedo, and it disappears where the ring profile
 * reaches zero instead of ending on a hard edge.
 */
export const contactPatchMaterial = (base: StandardMaterial): StandardMaterial => {
  const material = base.clone();
  material.useLighting = false;
  material.diffuse = new Color(1, 1, 1);
  material.depthWrite = false;
  material.blendType = 5; // BLEND_MULTIPLICATIVE
  material.useFog = true;
  material.cull = 1; // CULLFACE_NONE
  material.diffuseVertexColor = true;
  // The multiplier travels in rgb, so the shader has to read rgb rather than alpha.
  material.diffuseVertexColorChannel = "rgb";
  material.update();
  return material;
};

/**
 * How wide a piece is across the ground, from the geometry it is drawn with.
 *
 * Measured rather than declared: the registry carries no size, and a number
 * typed in per asset would be wrong the moment the model changes. The AABB of
 * every mesh under the node, in the node's own frame, times the entity's scale,
 * is the footprint the eye sees.
 */
export const footprintOf = (node: Entity, scale = 1): { halfWidth: number; halfDepth: number } => {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  node.forEach((child) => {
    const render = (child as Entity & { render?: { meshInstances: readonly { aabb: { getMin(): { x: number; z: number }; getMax(): { x: number; z: number } } }[] } }).render;
    for (const instance of render?.meshInstances ?? []) {
      const min = instance.aabb.getMin();
      const max = instance.aabb.getMax();
      if (min.x < minX) minX = min.x;
      if (max.x > maxX) maxX = max.x;
      if (min.z < minZ) minZ = min.z;
      if (max.z > maxZ) maxZ = max.z;
    }
  });
  if (!Number.isFinite(minX) || !Number.isFinite(minZ)) return { halfWidth: 0.22 * scale, halfDepth: 0.22 * scale };
  return {
    halfWidth: Math.max(0.03, ((maxX - minX) / 2) * scale),
    halfDepth: Math.max(0.03, ((maxZ - minZ) / 2) * scale),
  };
};
