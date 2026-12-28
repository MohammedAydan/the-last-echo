/**
 * Where a save lives. The game never touches a file path: it hands a slot id and
 * a payload to a store, and the host decides where that lands. The desktop host
 * writes through Rust (crates/native-core, atomic temp-then-rename); the browser
 * build uses localStorage so the same code path runs in both.
 */
import type { SaveGame } from "@echo/shared-contracts";

export interface SaveSlotInfo {
  readonly slot: string;
  readonly schemaVersion: number;
  readonly savedAt: string;
  readonly chapter: string;
}

export interface SaveStore {
  list(): Promise<readonly SaveSlotInfo[]>;
  /** Raw JSON as the host stored it; the contract validates it, not the store. */
  read(slot: string): Promise<unknown>;
  write(slot: string, payload: SaveGame): Promise<void>;
  remove(slot: string): Promise<void>;
}

/** A store that keeps saves in memory. Used by tests and by the capture tools. */
export class MemorySaveStore implements SaveStore {
  private readonly slots = new Map<string, string>();

  async list(): Promise<readonly SaveSlotInfo[]> {
    return [...this.slots.entries()]
      .map(([slot, raw]) => {
        const save = JSON.parse(raw) as SaveGame;
        return { slot, schemaVersion: save.schemaVersion, savedAt: save.savedAt, chapter: save.chapter };
      })
      .sort((a, b) => a.slot.localeCompare(b.slot));
  }

  async read(slot: string): Promise<unknown> {
    const raw = this.slots.get(slot);
    return raw === undefined ? null : (JSON.parse(raw) as unknown);
  }

  async write(slot: string, payload: SaveGame): Promise<void> {
    this.slots.set(slot, JSON.stringify(payload));
  }

  async remove(slot: string): Promise<void> {
    this.slots.delete(slot);
  }

  /** Test helper: the raw text stored for a slot, or null. */
  raw(slot: string): string | null {
    return this.slots.get(slot) ?? null;
  }
}
