/**
 * Interaction handlers for the recorder stations.
 *
 * The level validates an interaction id against this registry, so a station in
 * a manifest cannot name a handler that does not exist. The handlers themselves
 * are thin: they forward to the recorder runtime, which owns the puzzle state,
 * so the gameplay package stays free of DOM and audio.
 */
import type { InteractionId } from "@echo/shared-contracts";
import { InteractionRegistry, type IInteractable, type InteractionResult } from "../interaction.js";
import { createPhase0Interactions } from "../phase0-interactions.js";
import { createSiteInteractions } from "../site/interactions.js";
import { createInteractionLedger, type InteractionLedger } from "../site/ledger.js";

export const RECORDER_INTERACTION_IDS = [
  "puzzle_wall_calibration",
  "puzzle_three_vessels",
  "puzzle_decoy_gate",
] as const;

export interface RecorderInteractionHost {
  handle(id: InteractionId): Promise<InteractionResult>;
}

const host: { current: RecorderInteractionHost | null } = { current: null };

export const setRecorderInteractionHost = (next: RecorderInteractionHost | null): void => {
  host.current = next;
};

const PROMPTS: Readonly<Record<string, { ar: string; en: string }>> = {
  puzzle_wall_calibration: { ar: "اضغط E: ابعث نبضة من الجدار", en: "E: send a pulse from the wall" },
  puzzle_three_vessels: { ar: "اضغط E: اضرب الوعاء", en: "E: strike the vessel" },
  puzzle_decoy_gate: { ar: "اضغط E: افحص البوابة", en: "E: inspect the gate" },
};

export const createRecorderInteractions = (): InteractionRegistry => {
  const registry = new InteractionRegistry();
  for (const id of RECORDER_INTERACTION_IDS) {
    const prompt = PROMPTS[id] ?? { ar: "تفاعل", en: "interact" };
    const interactable: IInteractable = {
      id: id as InteractionId,
      canInteract: () => true,
      getPrompt: () => prompt,
      interact: async (): Promise<InteractionResult> => {
        const current = host.current;
        if (current === null) return { kind: "handled", events: [] };
        return current.handle(id as InteractionId);
      },
    };
    registry.register(interactable);
  }
  return registry;
};

/**
 * Every handler the shipping game registers: Phase 0, the recorder, and the
 * site props. The ledger is passed in when a caller wants to read what the
 * player has picked up or opened; the runtime can ignore it.
 */
export const createDefaultInteractions = (
  ledger: InteractionLedger = createInteractionLedger(),
): InteractionRegistry => {
  const registry = createPhase0Interactions();
  for (const interactable of createRecorderInteractions().all()) registry.register(interactable);
  for (const interactable of createSiteInteractions(ledger).all()) registry.register(interactable);
  return registry;
};
