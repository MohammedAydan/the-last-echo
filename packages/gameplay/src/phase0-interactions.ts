/**
 * Phase 0 interaction handlers. The first interactive object is the recorder
 * case in the Giza equipment room (levels/giza/GIZA_FIELD_BASE.level.json).
 */
import type { InteractionId } from "@echo/shared-contracts";
import { InteractionRegistry, type IInteractable, type InteractionResult } from "./interaction.js";

const recorderCase: IInteractable = {
  id: "inspect_recorder_case" as InteractionId,
  canInteract: () => true,
  getPrompt: () => ({
    ar: "افحص حقيبة جهاز التسجيل",
    en: "Inspect the recorder case",
  }),
  interact: async (): Promise<InteractionResult> => ({
    kind: "handled",
    events: [{ type: "evidence_mahmoud.add", amount: 1 }],
  }),
};

export const createPhase0Interactions = (): InteractionRegistry => {
  const registry = new InteractionRegistry();
  registry.register(recorderCase);
  return registry;
};
