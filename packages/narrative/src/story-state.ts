/**
 * Runtime holder for narrative state. One write path (applyStoryEvent), one
 * reader (resolveEnding), and a listener list so the UI can react without
 * polling.
 */
import {
  applyStoryEvent,
  createInitialStoryState,
  resolveEnding,
  type ContractIssue,
  type EndingId,
  type Result,
  type StoryEvent,
  type StoryState,
} from "@echo/shared-contracts";

export type StoryListener = (state: StoryState, event: StoryEvent) => void;

export class StoryStateStore {
  private state: StoryState = createInitialStoryState();
  private readonly listeners = new Set<StoryListener>();

  current(): StoryState {
    return this.state;
  }

  /**
   * Replaces the whole state with a validated one. Only the save loader calls
   * this: every gameplay change still goes through applyStoryEvent.
   */
  restore(state: StoryState): void {
    this.state = state;
  }

  /** Applies one event. A rejected event leaves the state untouched. */
  apply(event: StoryEvent): Result<StoryState, ContractIssue> {
    const next = applyStoryEvent(this.state, event);
    if (!next.ok) return next;
    this.state = next.value;
    for (const listener of this.listeners) listener(this.state, event);
    return next;
  }

  applyAll(events: readonly StoryEvent[]): readonly ContractIssue[] {
    const problems: ContractIssue[] = [];
    for (const event of events) {
      const result = this.apply(event);
      if (!result.ok) problems.push(result.error);
    }
    return problems;
  }

  ending(): Result<EndingId, ContractIssue> {
    return resolveEnding(this.state);
  }

  subscribe(listener: StoryListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
