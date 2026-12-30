import { describe, expect, it } from "vitest";
import { screenHasScrim, type UiScreen } from "./ui-state.js";

/**
 * The scrim is a layer with an owner: the renderer appends one for these
 * screens and takes it away again. A screen that is not here must leave nothing
 * behind it - a scrim left in the DOM dims every screen after it, and the frame
 * still looks plausible, which is how it survived a whole afternoon.
 */
describe("screenHasScrim", () => {
  it("dims the world behind the three modal screens", () => {
    expect(screenHasScrim("menu")).toBe(true);
    expect(screenHasScrim("paused")).toBe(true);
    expect(screenHasScrim("settings")).toBe(true);
  });

  it("leaves nothing behind the screens that are the game", () => {
    const transparent: UiScreen[] = ["loading", "title", "playing", "error"];
    for (const screen of transparent) expect(screenHasScrim(screen)).toBe(false);
  });
});
