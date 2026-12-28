/**
 * Two host stores behind one interface.
 *
 * Desktop: the Tauri commands in apps/desktop/src-tauri write through
 * crates/native-core, which does the atomic temp-then-rename and refuses paths
 * outside the save directory. Browser: localStorage, so the dev build and the
 * capture tools exercise the same contract.
 */
import type { SaveStore, SaveSlotInfo } from "@echo/persistence";
import type { SaveGame } from "@echo/shared-contracts";

const KEY_PREFIX = "echo.save.";

export class BrowserSaveStore implements SaveStore {
  constructor(private readonly storage: Storage = window.localStorage) {}

  async list(): Promise<readonly SaveSlotInfo[]> {
    const slots: SaveSlotInfo[] = [];
    for (let index = 0; index < this.storage.length; index += 1) {
      const key = this.storage.key(index);
      if (key === null || !key.startsWith(KEY_PREFIX)) continue;
      const raw = this.storage.getItem(key);
      if (raw === null) continue;
      try {
        const save = JSON.parse(raw) as SaveGame;
        slots.push({
          slot: key.slice(KEY_PREFIX.length),
          schemaVersion: save.schemaVersion,
          savedAt: save.savedAt,
          chapter: save.chapter,
        });
      } catch {
        // A corrupted slot is reported by list() being short, and by load()
        // refusing it. It is not allowed to break the list itself.
      }
    }
    return slots.sort((a, b) => a.slot.localeCompare(b.slot));
  }

  async read(slot: string): Promise<unknown> {
    const raw = this.storage.getItem(KEY_PREFIX + slot);
    return raw === null ? null : (JSON.parse(raw) as unknown);
  }

  async write(slot: string, payload: SaveGame): Promise<void> {
    this.storage.setItem(KEY_PREFIX + slot, JSON.stringify(payload));
  }

  async remove(slot: string): Promise<void> {
    this.storage.removeItem(KEY_PREFIX + slot);
  }
}

interface TauriInvoke {
  (command: string, args?: Record<string, unknown>): Promise<unknown>;
}

const tauriInvoke = (): TauriInvoke | null => {
  const host = (globalThis as { __TAURI_INTERNALS__?: { invoke?: TauriInvoke } }).__TAURI_INTERNALS__;
  return host?.invoke ?? null;
};

export const hasDesktopHost = (): boolean => tauriInvoke() !== null;

export class TauriSaveStore implements SaveStore {
  constructor(private readonly invoke: TauriInvoke) {}

  async list(): Promise<readonly SaveSlotInfo[]> {
    const slots = (await this.invoke("save_list")) as readonly {
      slot: string;
      schemaVersion: number;
      savedAt: string;
      chapter: string;
    }[];
    return slots.map((info) => ({
      slot: info.slot,
      schemaVersion: info.schemaVersion,
      savedAt: info.savedAt,
      chapter: info.chapter,
    }));
  }

  async read(slot: string): Promise<unknown> {
    return this.invoke("save_read", { slot });
  }

  async write(slot: string, payload: SaveGame): Promise<void> {
    await this.invoke("save_write", { slot, payload });
  }

  async remove(slot: string): Promise<void> {
    await this.invoke("save_delete", { slot });
  }
}

/** The store the current host can actually provide. */
export const createHostSaveStore = (): SaveStore => {
  const invoke = tauriInvoke();
  return invoke === null ? new BrowserSaveStore() : new TauriSaveStore(invoke);
};
