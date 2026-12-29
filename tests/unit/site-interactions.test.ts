/**
 * Interaction wiring, proved the way a player meets it.
 *
 * The Giza manifest names an interaction id for every interactive entity, and
 * this walks those entities through the same registry the runtime builds, calls
 * `interact` on each one, and checks the world changed. A test that only
 * asserted the flag exists would pass on a manifest full of ids with no
 * handlers behind them.
 *
 * The counts are asserted as numbers on purpose: adding a prop should be a
 * deliberate edit to this file, and removing one from the manifest without
 * deciding to should fail here.
 */
import { describe, expect, it } from "vitest";
import { createDefaultInteractions, createInteractionLedger, SITE_BEHAVIOURS, SITE_INTERACTIONS, siteInteractionById } from "@echo/gameplay";
import type { InteractionContext } from "@echo/gameplay";
import { applyStoryEvent, createInitialStoryState } from "@echo/shared-contracts";
import { loadGizaLevel } from "../helpers/repo.js";

const level = loadGizaLevel() as { entities: { id: string; asset: string; interactive?: boolean; interactionId?: string }[] };
const interactive = level.entities.filter((entity) => entity.interactive === true);

const context = (inventory: readonly string[] = []): InteractionContext => ({
  levelId: "GIZA_FIELD_BASE",
  storyFlags: {},
  inventory,
});

/** The 25 site props, by the entity ids the manifest gives them. */
const WIRED: Readonly<Record<string, string>> = {
  generator_01: "use_generator",
  crate_01: "open_crate_supply",
  crate_02: "open_crate_finds",
  crate_03: "open_crate_military",
  crate_plain_01: "open_crate_plain_a",
  crate_plain_02: "open_crate_plain_b",
  chest_trench_01: "open_chest_trench",
  bucket_floor_01: "open_bucket_a",
  bucket_floor_02: "open_bucket_b",
  basket_floor_01: "open_basket",
  barrel_01: "open_barrel",
  can_floor_01: "use_watering_can",
  crowbar_01: "use_crowbar",
  trowel_01: "take_trowel",
  hammer_01: "take_hammer",
  trowel_floor_01: "take_trowel_floor",
  spade_floor_01: "take_spade",
  pickaxe_floor_01: "take_pickaxe",
  ladder_pit: "climb_ladder_pit",
  ladder_trench: "climb_ladder_trench",
  ladder_01: "climb_ladder_a",
  ladder_02: "climb_ladder_b",
  rod_floor_01: "inspect_plank",
  broom_floor_01: "use_broom",
  compass_01: "inspect_compass",
};

describe("site interaction wiring", () => {
  it("wires the 25 site props plus the recorder case, and no more", () => {
    expect(interactive.length).toBe(26);
    expect(interactive.map((entity) => entity.id).sort()).toEqual([...Object.keys(WIRED), "recorder_case_01"].sort());
  });

  it("names a handler the shipping registry actually contains, for every one of them", () => {
    const registry = createDefaultInteractions();
    for (const entity of interactive) {
      expect(entity.interactionId, `${entity.id} has no interactionId`).toBeDefined();
      expect(registry.has(entity.interactionId!), `${entity.id} names ${entity.interactionId}, which has no handler`).toBe(true);
    }
  });

  it("fires every wired entity and changes the world, through the registry the runtime builds", async () => {
    const ledger = createInteractionLedger();
    const registry = createDefaultInteractions(ledger);
    let story = createInitialStoryState();

    for (const entity of interactive) {
      const interactable = registry.get(entity.interactionId!)!;
      expect(interactable.canInteract(context()), `${entity.id} is not interactable before use`).toBe(true);
      const result = await interactable.interact(context());
      expect(result.kind, `${entity.id} was rejected: ${result.kind === "rejected" ? result.reason : ""}`).toBe("handled");
      if (result.kind !== "handled") continue;
      for (const event of result.events) {
        const applied = applyStoryEvent(story, event);
        expect(applied.ok).toBe(true);
        if (applied.ok) story = applied.value;
      }
      // Every wired entity leaves a mark: the recorder writes a story flag, the
      // site props write the ledger the player reads back as inventory and open
      // state.
      const changed = ledger.count(entity.interactionId!) > 0 || result.events.length > 0;
      expect(changed, `${entity.id} fired but changed nothing`).toBe(true);
    }

    // The recorder is the one that moves narrative state today.
    expect(story.evidence_mahmoud).toBe(1);
    // 25 site props each recorded once; the recorder does not use the ledger.
    expect(ledger.inventory().sort()).toEqual(["crowbar", "hammer", "pickaxe", "spade", "trowel"]);
    expect(ledger.isOpen("open_crate_supply")).toBe(true);
    expect(ledger.isOpen("open_chest_trench")).toBe(true);
    expect(ledger.count("climb_ladder_pit")).toBe(1);
  });

  it("exercises every behaviour in the closed set, and registers no behaviour nothing uses", () => {
    const used = new Set(interactive.map((entity) => siteInteractionById(entity.interactionId!)?.behaviour).filter(Boolean));
    expect([...used].sort()).toEqual([...SITE_BEHAVIOURS].sort());
    for (const definition of SITE_INTERACTIONS) expect(SITE_BEHAVIOURS).toContain(definition.behaviour);
  });

  it("registers no site handler that no entity uses", () => {
    const wiredIds = new Set(interactive.map((entity) => entity.interactionId));
    for (const definition of SITE_INTERACTIONS) {
      expect(wiredIds.has(definition.id), `${definition.id} is registered but nothing in the level uses it`).toBe(true);
    }
  });

  it("speaks both languages on every prompt", () => {
    for (const definition of SITE_INTERACTIONS) {
      expect(definition.prompt.ar.trim().length, `${definition.id} has no Arabic prompt`).toBeGreaterThan(0);
      expect(definition.prompt.en.trim().length, `${definition.id} has no English prompt`).toBeGreaterThan(0);
      expect(definition.prompt.ar).not.toBe(definition.prompt.en);
    }
  });
});

describe("site interaction behaviour", () => {
  const fire = async (id: string, inventory: readonly string[] = []) => {
    const ledger = createInteractionLedger();
    const registry = createDefaultInteractions(ledger);
    const interactable = registry.get(id)!;
    const first = await interactable.interact(context(inventory));
    return { ledger, interactable, first };
  };

  it("takes a tool once, and then it is not there any more", async () => {
    const { ledger, interactable, first } = await fire("take_trowel");
    expect(first.kind).toBe("handled");
    expect(ledger.inventory()).toContain("trowel");
    expect(interactable.canInteract(context())).toBe(false);
    const second = await interactable.interact(context());
    expect(second.kind).toBe("rejected");
  });

  it("opens a container once, and its prompt says so", async () => {
    const { ledger, interactable, first } = await fire("open_chest_trench");
    expect(first.kind).toBe("handled");
    expect(ledger.isOpen("open_chest_trench")).toBe(true);
    expect(interactable.getPrompt(context()).en).toContain("(open)");
    const second = await interactable.interact(context());
    expect(second.kind).toBe("rejected");
  });

  it("uses a machine once and refuses the second try", async () => {
    const { ledger, interactable, first } = await fire("use_generator");
    expect(first.kind).toBe("handled");
    expect(ledger.count("use_generator")).toBe(1);
    expect(interactable.canInteract(context())).toBe(false);
    expect((await interactable.interact(context())).kind).toBe("rejected");
  });

  it("leaves a ladder usable, and counts the climbs", async () => {
    const { ledger, interactable } = await fire("climb_ladder_pit");
    expect(interactable.canInteract(context())).toBe(true);
    await interactable.interact(context());
    expect(ledger.count("climb_ladder_pit")).toBe(2);
  });

  it("changes the prompt after an inspection", async () => {
    const { interactable, first } = await fire("inspect_compass");
    expect(first.kind).toBe("handled");
    expect(interactable.getPrompt(context()).en).toContain("(done)");
  });

  it("gives the crowbar to the player when they use it off the ground", async () => {
    const { ledger } = await fire("use_crowbar", []);
    expect(ledger.inventory()).toContain("crowbar");
  });

  it("does not hand out the crowbar again when the player already carries one", async () => {
    const { ledger, first } = await fire("use_crowbar", ["crowbar"]);
    expect(first.kind).toBe("handled");
    // The ledger only holds what it handed out; a crowbar already in the pack is
    // the player's, and using it must not duplicate it.
    expect(ledger.inventory()).not.toContain("crowbar");
  });
});
