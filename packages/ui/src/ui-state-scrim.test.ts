import { describe, expect, it } from "vitest";
import { screenHasScrim, type UiScreen } from "./ui-state.js";

/**
 * The scrim is a layer with an owner: the renderer appends one for these
 * screens and takes it away again. A screen that is not here must leave nothing
 * behind it - a scrim left in the DOM dims every screen after it, and the frame
 * still looks plausible, which is how it survived a whole afternoon.
 */
describe("screenHasScrim", () => {
  it("dims the world behind every screen that is not the game", () => {
    const dimmed: UiScreen[] = ["loading", "title", "menu", "paused", "settings", "error"];
    for (const screen of dimmed) expect(screenHasScrim(screen)).toBe(true);
  });

  it("leaves nothing behind the game itself", () => {
    expect(screenHasScrim("playing")).toBe(false);
  });
});
