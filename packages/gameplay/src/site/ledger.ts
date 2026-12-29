/**
 * What an interaction has done to the world so far.
 *
 * The story flags are a closed set (docs/STORY_BIBLE.md 10.8): a crate lid is
 * not one of them, and nothing in this package may add a narrative variable to
 * make a prop feel interactive. So the state a site interaction changes lives
 * here, where a player can see it: what has been picked up, what has been
 * opened, and how many times a thing has been used.
 */
export class InteractionLedger {
  private readonly counts = new Map<string, number>();
  private readonly picked: string[] = [];
  private readonly open = new Set<string>();
  private readonly examined = new Set<string>();

  /** How many times this interaction has fired. */
  count(id: string): number {
    return this.counts.get(id) ?? 0;
  }

  /** What the player is carrying, in the order it was picked up. */
  inventory(): readonly string[] {
    return [...this.picked];
  }

  isOpen(id: string): boolean {
    return this.open.has(id);
  }

  hasExamined(id: string): boolean {
    return this.examined.has(id);
  }

  record(id: string): void {
    this.counts.set(id, this.count(id) + 1);
  }

  pickUp(item: string): void {
    if (!this.picked.includes(item)) this.picked.push(item);
  }

  markOpen(id: string): void {
    this.open.add(id);
  }

  markExamined(id: string): void {
    this.examined.add(id);
  }
}

export const createInteractionLedger = (): InteractionLedger => new InteractionLedger();
