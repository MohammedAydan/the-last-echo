import { describe, expect, it } from "vitest";
import { InteractionRegistry, createPhase0Interactions } from "@echo/gameplay";
import type { InteractionId, IInteractable } from "@echo/gameplay";

describe("interaction registry", () => {
  it("registers the Phase 0 recorder case", () => {
    const registry = createPhase0Interactions();
    expect(registry.has("inspect_recorder_case")).toBe(true);
  });

  it("refuses a duplicate id", () => {
    const registry = new InteractionRegistry();
    const stub: IInteractable = {
      id: "inspect_recorder_case" as InteractionId,
      canInteract: () => true,
      getPrompt: () => ({ ar: "افحص", en: "Inspect" }),
      interact: async () => ({ kind: "handled", events: [] }),
    };
    registry.register(stub);
    expect(() => registry.register(stub)).toThrow(/already registered/);
  });

  it("returns a handled result with the story event it emits", async () => {
    const registry = createPhase0Interactions();
    const interactable = registry.get("inspect_recorder_case");
    expect(interactable).toBeDefined();
    const result = await interactable!.interact({ levelId: "GIZA_FIELD_BASE", storyFlags: {}, inventory: [] });
    expect(result).toEqual({ kind: "handled", events: [{ type: "evidence_mahmoud.add", amount: 1 }] });
  });
});
