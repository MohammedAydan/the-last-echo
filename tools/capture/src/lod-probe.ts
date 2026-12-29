/**
 * Which LOD tier does the scene actually draw?
 *
 * The registry ships tiers for 96 assets and the cost harness has a `tiers`
 * histogram that falls back to "everything is tier 0" when nothing sets it, so
 * the honest question is not "is the switch wired" but "at a distance where L2
 * should apply, how many triangles does this entity's subtree draw". This walks
 * the live scene graph at two distances per entity, so the answer is a number
 * rather than a reading of scene.ts.
 *
 * Run: pnpm lod:probe
 */
import { launch, waitForReady } from "./browser.js";
import { startPreviewServer } from "./server.js";
import { DEFAULT_URL } from "./paths.js";

interface Probe {
  readonly entity: string;
  /** Eye positions: one close enough for L0, one far enough that L2 should apply. */
  readonly near: readonly [number, number, number];
  readonly far: readonly [number, number, number];
  readonly lookAt: readonly [number, number, number];
}

const PROBES: readonly Probe[] = [
  { entity: "sandbag_0", near: [4.6, 1.2, -1.4], far: [30, 6, -30], lookAt: [3.2, 0.1, 0.85] },
  { entity: "crate_03", near: [-1.6, 1.2, 8.4], far: [-30, 8, 30], lookAt: [-3.5, 0.5, 6.4] },
  { entity: "ladder_01", near: [16.6, 1.4, 9.0], far: [40, 10, 30], lookAt: [13.6, 0.6, 9.0] },
];

const main = async (): Promise<void> => {
  const server = await startPreviewServer(DEFAULT_URL);
  const { browser, page } = await launch({ width: 1280, height: 720 });
  try {
    await page.goto(`${DEFAULT_URL}?capture=1`, { waitUntil: "domcontentloaded" });
    await waitForReady(page);

    for (const probe of PROBES) {
      for (const [label, eye] of [["near", probe.near], ["far", probe.far]] as const) {
        const yaw = (Math.atan2(-(probe.lookAt[0] - eye[0]), -(probe.lookAt[2] - eye[2])) * 180) / Math.PI;
        const horizontal = Math.hypot(probe.lookAt[0] - eye[0], probe.lookAt[2] - eye[2]);
        const pitch = (Math.atan2(probe.lookAt[1] - eye[1], horizontal) * 180) / Math.PI;
        await page.evaluate(
          ([x, y, z, yawDegrees, pitchDegrees]) => {
            const player = (window as unknown as Record<string, any>)["__ECHO_PLAYER__"];
            player?.setViewFree?.([x, y - 1.7, z], yawDegrees, pitchDegrees);
          },
          [eye[0], eye[1], eye[2], yaw, pitch] as const,
        );
        await page.waitForTimeout(600);
        const measured = await page.evaluate((entityId: string) => {
          const app = (window as unknown as Record<string, any>)["__ECHO_ENGINE__"];
          const node = app?.root?.findByName?.(entityId);
          if (node === undefined || node === null) return { found: false as const };
          let instances = 0;
          let triangles = 0;
          const meshes: string[] = [];
          node.forEach((child: any) => {
            const render = child.render;
            if (render === undefined) return;
            for (const instance of render.meshInstances ?? []) {
              instances += 1;
              let tris = 0;
              for (const primitive of instance.mesh?.primitive ?? []) tris += (primitive.count ?? 0) / 3;
              triangles += tris;
              meshes.push(`${instance.mesh?.name ?? "?"}:${Math.round(tris)}`);
            }
          });
          return { found: true as const, instances, triangles: Math.round(triangles), meshes: meshes.slice(0, 8) };
        }, probe.entity);
        console.log(`lod-probe ${probe.entity} ${label} ${JSON.stringify(measured)}`);
      }
    }
    console.log("lod-probe done");
  } finally {
    await browser.close();
    server.stop();
  }
};

void main();
