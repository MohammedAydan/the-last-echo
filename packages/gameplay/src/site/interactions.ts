/**
 * The site's interactables, as data.
 *
 * Twenty-five props in the Giza manifest are things a player can walk up to:
 * tools, crates, a chest, containers, ladders, the generator, a plank, a broom
 * and the compass. They are not twenty-five handlers. Each row says which
 * behaviour it has, what it is called in Arabic and English, and what it hands
 * the player; the behaviours themselves are a closed set implemented once.
 *
 * A behaviour is the only place that decides what "opening" means, so a crate
 * and a chest cannot drift apart, and a new prop is a row rather than a branch.
 * Interaction ids are the contract the level manifest validates against.
 */
import type { InteractionId, StoryEvent } from "@echo/shared-contracts";
import {
  InteractionRegistry,
  type IInteractable,
  type InteractionContext,
  type InteractionResult,
} from "../interaction.js";
import { createInteractionLedger, type InteractionLedger } from "./ledger.js";

/**
 * The closed set of things a site prop can do.
 *
 * - `take`    pick it up; it leaves the world and enters the inventory.
 * - `open`    a container; it opens once and stays open.
 * - `use`     it does its job, once: the generator starts, the can wets the spoil.
 * - `climb`   a ladder; it stays usable, so its state is how often it was climbed.
 * - `inspect` look closely; the prompt changes once you have.
 */
export type SiteBehaviour = "take" | "open" | "use" | "climb" | "inspect";

export const SITE_BEHAVIOURS: readonly SiteBehaviour[] = ["take", "open", "use", "climb", "inspect"];

export interface SiteInteractionDefinition {
  readonly id: string;
  readonly behaviour: SiteBehaviour;
  /** What the object is, in the words the player reads. */
  readonly prompt: { readonly ar: string; readonly en: string };
  /** For `take`: the inventory item it becomes. */
  readonly item?: string;
  /** Story events, where the object genuinely carries narrative state. */
  readonly events?: readonly StoryEvent[];
}

/**
 * The 25 site interactables, keyed to the entity ids in
 * levels/giza/GIZA_FIELD_BASE.level.json, in the manifest's own group order:
 * tools, crates, chest, containers, site equipment, compass.
 */
export const SITE_INTERACTIONS: readonly SiteInteractionDefinition[] = [
  // Tools a digger leaves where they were last used.
  { id: "take_trowel", behaviour: "take", item: "trowel", prompt: { ar: "التقط المالج", en: "Pick up the trowel" } },
  { id: "take_hammer", behaviour: "take", item: "hammer", prompt: { ar: "التقط المطرقة", en: "Pick up the hammer" } },
  {
    id: "take_trowel_floor",
    behaviour: "take",
    item: "trowel",
    prompt: { ar: "التقط المالج من الأرض", en: "Pick up the trowel from the floor" },
  },
  { id: "take_spade", behaviour: "take", item: "spade", prompt: { ar: "التقط الرفش", en: "Pick up the spade" } },
  { id: "take_pickaxe", behaviour: "take", item: "pickaxe", prompt: { ar: "التقط الفأس", en: "Pick up the pickaxe" } },
  { id: "use_crowbar", behaviour: "use", prompt: { ar: "ارفع بالعتلة", en: "Pry with the crowbar" } },

  // Stores: three by the equipment tent, two by the pit edge.
  { id: "open_crate_supply", behaviour: "open", prompt: { ar: "افتح صندوق المؤن", en: "Open the supply crate" } },
  { id: "open_crate_finds", behaviour: "open", prompt: { ar: "افتح صندوق اللقى", en: "Open the finds crate" } },
  { id: "open_crate_military", behaviour: "open", prompt: { ar: "افتح الصندوق العسكري", en: "Open the military crate" } },
  { id: "open_crate_plain_a", behaviour: "open", prompt: { ar: "افتح الصندوق", en: "Open the crate" } },
  { id: "open_crate_plain_b", behaviour: "open", prompt: { ar: "افتح الصندوق الصغير", en: "Open the small crate" } },
  { id: "open_chest_trench", behaviour: "open", prompt: { ar: "افتح صندوق الأدوات", en: "Open the tool chest" } },

  // Containers that hold what the trench throws up.
  { id: "open_bucket_a", behaviour: "open", prompt: { ar: "افحص الدلو", en: "Check the bucket" } },
  { id: "open_bucket_b", behaviour: "open", prompt: { ar: "افحص الدلو الثاني", en: "Check the second bucket" } },
  { id: "open_basket", behaviour: "open", prompt: { ar: "افحص سلة اللقى", en: "Check the finds basket" } },
  { id: "open_barrel", behaviour: "open", prompt: { ar: "افحص البرميل", en: "Check the barrel" } },
  { id: "use_watering_can", behaviour: "use", prompt: { ar: "بلّل التراب", en: "Damp the spoil" } },

  // Site equipment.
  { id: "climb_ladder_pit", behaviour: "climb", prompt: { ar: "اصعد سلم الحفرة", en: "Climb the pit ladder" } },
  { id: "climb_ladder_trench", behaviour: "climb", prompt: { ar: "اصعد سلم الخندق", en: "Climb the trench ladder" } },
  { id: "climb_ladder_a", behaviour: "climb", prompt: { ar: "اصعد السلم", en: "Climb the ladder" } },
  { id: "climb_ladder_b", behaviour: "climb", prompt: { ar: "اصعد السلم القصير", en: "Climb the short ladder" } },
  { id: "use_generator", behaviour: "use", prompt: { ar: "شغّل المولّد", en: "Start the generator" } },
  { id: "inspect_plank", behaviour: "inspect", prompt: { ar: "افحص اللوح", en: "Examine the plank" } },
  { id: "use_broom", behaviour: "use", prompt: { ar: "اكنس التراب", en: "Sweep the dust" } },

  // The compass, on the survey table.
  { id: "inspect_compass", behaviour: "inspect", prompt: { ar: "افحص البوصلة", en: "Examine the compass" } },
];

/** One interactable, built from its row and the ledger it writes to. */
const build = (definition: SiteInteractionDefinition, ledger: InteractionLedger): IInteractable => ({
  id: definition.id as InteractionId,
  canInteract: (_context: InteractionContext): boolean => {
    switch (definition.behaviour) {
      case "take":
        return ledger.count(definition.id) === 0;
      case "open":
        return !ledger.isOpen(definition.id);
      case "use":
        return ledger.count(definition.id) === 0;
      case "climb":
      case "inspect":
        return true;
    }
  },
  getPrompt: (_context: InteractionContext) => {
    const { ar, en } = definition.prompt;
    if (definition.behaviour === "inspect" && ledger.hasExamined(definition.id)) {
      return { ar: `${ar} (تم)`, en: `${en} (done)` };
    }
    if (definition.behaviour === "open" && ledger.isOpen(definition.id)) {
      return { ar: `${ar} (مفتوح)`, en: `${en} (open)` };
    }
    return { ar, en };
  },
  interact: async (context: InteractionContext): Promise<InteractionResult> => {
    switch (definition.behaviour) {
      case "take": {
        const item = definition.item ?? definition.id;
        if (ledger.count(definition.id) > 0) {
          return { kind: "rejected", reason: `${item} has already been picked up` };
        }
        ledger.pickUp(item);
        ledger.record(definition.id);
        return { kind: "handled", events: definition.events ?? [] };
      }
      case "open": {
        if (ledger.isOpen(definition.id)) return { kind: "rejected", reason: "it is already open" };
        ledger.markOpen(definition.id);
        ledger.record(definition.id);
        return { kind: "handled", events: definition.events ?? [] };
      }
      case "use": {
        if (ledger.count(definition.id) > 0) return { kind: "rejected", reason: "it has already been used" };
        // The crowbar lies on the trench floor: using it picks it up and levers
        // with it in one action, which is what the player expects from a tool
        // they are standing over.
        if (definition.id === "use_crowbar" && !context.inventory.includes("crowbar")) ledger.pickUp("crowbar");
        ledger.record(definition.id);
        return { kind: "handled", events: definition.events ?? [] };
      }
      case "climb": {
        ledger.record(definition.id);
        // The runtime moves the player: this handler knows what was climbed,
        // not where the ground is.
        return { kind: "handled", events: definition.events ?? [], climb: true };
      }
      case "inspect": {
        ledger.markExamined(definition.id);
        ledger.record(definition.id);
        return { kind: "handled", events: definition.events ?? [] };
      }
    }
  },
});

/** Every site interactable, writing to one ledger. */
export const createSiteInteractions = (ledger: InteractionLedger = createInteractionLedger()): InteractionRegistry => {
  const registry = new InteractionRegistry();
  for (const definition of SITE_INTERACTIONS) registry.register(build(definition, ledger));
  return registry;
};

export const siteInteractionIds = (): readonly string[] => SITE_INTERACTIONS.map((definition) => definition.id);

export const siteInteractionById = (id: string): SiteInteractionDefinition | undefined =>
  SITE_INTERACTIONS.find((definition) => definition.id === id);
