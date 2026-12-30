/**
 * Interaction contract (plan section 6.3). Every interactable has a stable ID,
 * a localised prompt, conditions and a result; no door or drawer logic belongs
 * in the player controller.
 */
import type { InteractionId, StoryEvent } from "@echo/shared-contracts";

export interface InteractionContext {
  readonly levelId: string;
  readonly storyFlags: Readonly<Record<string, number | boolean | string | null>>;
  readonly inventory: readonly string[];
}

export type InteractionResult =
  | {
      readonly kind: "handled";
      readonly events: readonly StoryEvent[];
      /**
       * The interaction is a climb: the runtime that owns the player moves them
       * out of the cut. The handler cannot do it itself - it has no player and
       * no geometry - and a climb that only records to a ledger is a prompt on
       * a ladder that does nothing.
       */
      readonly climb?: true;
    }
  | { readonly kind: "rejected"; readonly reason: string };

export interface IInteractable {
  readonly id: InteractionId;
  canInteract(context: InteractionContext): boolean;
  getPrompt(context: InteractionContext): { readonly ar: string; readonly en: string };
  interact(context: InteractionContext): Promise<InteractionResult>;
}

export class InteractionRegistry {
  private readonly interactables = new Map<string, IInteractable>();

  register(interactable: IInteractable): void {
    if (this.interactables.has(interactable.id)) {
      throw new Error(`interaction "${interactable.id}" is already registered`);
    }
    this.interactables.set(interactable.id, interactable);
  }

  has(id: string): boolean {
    return this.interactables.has(id);
  }

  get(id: string): IInteractable | undefined {
    return this.interactables.get(id);
  }

  all(): readonly IInteractable[] {
    return [...this.interactables.values()];
  }

  ids(): ReadonlySet<string> {
    return new Set(this.interactables.keys());
  }
}
