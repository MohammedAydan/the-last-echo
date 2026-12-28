/**
 * The credits panel.
 *
 * The licence obligations are not a document that lives beside the game: CC BY
 * requires the credit to be reachable where the work is used. This renders the
 * manifest that `pnpm credits:build` generates from the library index, so the
 * screen and the document are the same content and neither is written by hand.
 *
 * It is opened from the HUD line and by its own key, and it is deliberately
 * plain DOM: it has to work in the browser build and in the desktop shell
 * without either of them knowing it exists.
 */
const MANIFEST_URL = "./data/manifests/credits.json";

interface CreditEntry {
  readonly assetId: string;
  readonly name: string;
  readonly creator: string;
  readonly licence: string;
  readonly licenceUrl: string;
}

interface CreditsManifest {
  readonly attribution: readonly CreditEntry[];
  readonly shareAlike: readonly CreditEntry[];
  readonly original: readonly CreditEntry[];
  readonly publicDomain: readonly CreditEntry[];
}

export interface CreditsPanel {
  open(): void;
  close(): void;
  toggle(): void;
  readonly isOpen: () => boolean;
  dispose(): void;
}

const section = (title: string, intro: string, entries: readonly CreditEntry[]): HTMLElement | null => {
  if (entries.length === 0) return null;
  const block = document.createElement("section");
  const heading = document.createElement("h3");
  heading.textContent = `${title} (${entries.length})`;
  block.append(heading);
  const note = document.createElement("p");
  note.className = "echo-credits-note";
  note.textContent = intro;
  block.append(note);
  const list = document.createElement("ul");
  for (const entry of entries) {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = entry.name;
    const by = document.createElement("span");
    by.className = "echo-credits-by";
    by.textContent = ` — ${entry.creator}`;
    item.append(name, by);
    if (entry.licenceUrl.length > 0) {
      const link = document.createElement("a");
      link.href = entry.licenceUrl;
      link.target = "_blank";
      link.rel = "noreferrer noopener";
      link.textContent = ` · ${entry.licence}`;
      item.append(link);
    }
    list.append(item);
  }
  block.append(list);
  return block;
};

export const createCreditsPanel = (): CreditsPanel => {
  const root = document.createElement("div");
  root.id = "echo-credits";
  root.hidden = true;

  const panel = document.createElement("div");
  panel.className = "echo-credits-panel";
  const title = document.createElement("h2");
  title.textContent = "Credits";
  panel.append(title);
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Close (C)";
  close.className = "echo-credits-close";
  panel.append(close);
  const body = document.createElement("div");
  body.className = "echo-credits-body";
  body.textContent = "Loading credits…";
  panel.append(body);
  root.append(panel);
  document.body.append(root);

  let loaded = false;
  const load = async (): Promise<void> => {
    if (loaded) return;
    try {
      const response = await fetch(MANIFEST_URL);
      if (!response.ok) throw new Error(`${response.status}`);
      const manifest = (await response.json()) as CreditsManifest;
      body.textContent = "";
      const blocks = [
        section("Attribution required", "Used in the game, credited as their licences require.", manifest.attribution),
        section("Attribution required, share-alike", "CC BY-SA material, kept apart because the term differs.", manifest.shareAlike),
        section("Made in this repository", "Original work.", manifest.original),
        section("Public domain", "No obligation; listed so every shipped file has a provenance.", manifest.publicDomain),
      ].filter((block): block is HTMLElement => block !== null);
      if (blocks.length === 0) {
        body.textContent = "The credits manifest is empty. Run pnpm credits:build.";
      }
      for (const block of blocks) body.append(block);
      loaded = true;
    } catch (error) {
      body.textContent = `The credits could not be loaded (${String(error)}).`;
    }
  };

  const open = (): void => {
    root.hidden = false;
    void load();
  };
  const closePanel = (): void => {
    root.hidden = true;
  };
  const toggle = (): void => {
    if (root.hidden) open();
    else closePanel();
  };

  close.addEventListener("click", closePanel);
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "c" || event.key === "C") {
      if (event.target instanceof HTMLInputElement) return;
      toggle();
    } else if (event.key === "Escape" && !root.hidden) {
      closePanel();
    }
  };
  window.addEventListener("keydown", onKey);

  return {
    open,
    close: closePanel,
    toggle,
    isOpen: () => !root.hidden,
    dispose: () => {
      window.removeEventListener("keydown", onKey);
      root.remove();
    },
  };
};
