/**
 * Turns the player's gaze into interactions: shows the prompt for whatever is
 * in front of the player, runs the handler on E, and pushes the resulting story
 * events through the one narrative write path.
 *
 * It owns no game rules. A door, a drawer or a tape is an IInteractable; this
 * file only decides when to ask one.
 */
import type { Application } from "playcanvas";
import type { InteractionRegistry } from "@echo/gameplay";
import type { PlayerRuntime } from "./player-runtime.js";
import { StoryStateStore } from "@echo/narrative";
import {
  INTERACTION_CLIMB_EVENT,
  INTERACTION_RAN_EVENT,
  INTERACTION_REJECTED_EVENT,
  type InteractionId,
  type StoryEvent,
} from "@echo/shared-contracts";

export interface InteractionRuntime {
  readonly story: StoryStateStore;
  state(): ReturnType<StoryStateStore["current"]>;
  /** Interactions that actually ran, oldest first. Saved as the evidence log. */
  history(): readonly InteractionId[];
  prompt(): { interactionId: InteractionId; ar: string; en: string } | null;
  interact(): Promise<{ interactionId: InteractionId; events: readonly StoryEvent[] } | null>;
  dispose(): void;
}

export interface InteractionRuntimeOptions {
  readonly app: Application;
  readonly player: PlayerRuntime;
  readonly interactions: InteractionRegistry;
  readonly levelId: string;
  readonly promptElement: HTMLElement | null;
  readonly story?: StoryStateStore;
}

export const createInteractionRuntime = (options: InteractionRuntimeOptions): InteractionRuntime => {
  const story = options.story ?? new StoryStateStore();
  const { player, interactions, promptElement } = options;
  let current: { interactionId: InteractionId; ar: string; en: string } | null = null;
  const completed: InteractionId[] = [];
  let lastRendered = "";

  const context = () => ({
    levelId: options.levelId,
    storyFlags: story.current() as unknown as Record<string, number | boolean | string | null>,
    inventory: [] as readonly string[],
  });

  const evaluate = (): void => {
    const pick = player.controller.pick();
    const interactable = pick === null ? undefined : interactions.get(pick.interactionId);
    if (pick === null || interactable === undefined || !interactable.canInteract(context())) {
      current = null;
    } else {
      const prompt = interactable.getPrompt(context());
      current = { interactionId: pick.interactionId, ar: prompt.ar, en: prompt.en };
    }

    if (promptElement !== null) {
      const text = current === null ? "" : current.ar;
      if (text !== lastRendered) {
        lastRendered = text;
        promptElement.textContent = text;
        promptElement.hidden = text.length === 0;
      }
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.code === "KeyE" && current !== null) void run();
  };

  const run = async (): Promise<{ interactionId: InteractionId; events: readonly StoryEvent[] } | null> => {
    if (current === null) return null;
    const interactable = interactions.get(current.interactionId);
    if (interactable === undefined) return null;
    const result = await interactable.interact(context());
    if (result.kind === "rejected") {
      options.app.fire(INTERACTION_REJECTED_EVENT, { interactionId: current.interactionId, reason: result.reason });
      return null;
    }
    if (result.climb === true) {
      // A ladder is the one interaction whose consequence is a move, and the
      // move belongs to whatever owns the player, not to the handler.
      const climbed = player.climb(current.interactionId);
      options.app.fire(INTERACTION_CLIMB_EVENT, { interactionId: current.interactionId, climbed });
    }
    if (!completed.includes(current.interactionId)) completed.push(current.interactionId);
    const problems = story.applyAll(result.events);
    options.app.fire(INTERACTION_RAN_EVENT, { interactionId: current.interactionId, events: result.events, problems });
    return { interactionId: current.interactionId, events: result.events };
  };

  options.app.on("update", evaluate);
  window.addEventListener("keydown", onKeyDown);

  const api: InteractionRuntime = {
    story,
    state: () => story.current(),
    history: () => [...completed],
    prompt: () => current,
    interact: run,
    dispose: () => {
      options.app.off("update", evaluate);
      window.removeEventListener("keydown", onKeyDown);
    },
  };
  window.__ECHO_INTERACTION__ = api;
  return api;
};
