import { describe, expect, it } from "vitest";
import { DISPLAY_MAP, PANEL_DISPLAY_PLACE, PANEL_PLACES, firstPartyViews, type DisplayEntry } from "../../uikit-components/src/display-map";
import { DISPLAY_PLACES, displayPlace, isDisplayPlace, viewPlaceProblems } from "./display-places";
import { PLUGIN_VIEW_DISPLAY_PLACE, PLUGIN_VIEW_PLACES } from "./plugin-view";
import { PREINSTALLED_PLUGINS } from "./preinstalled-plugins";

const mapViews = Object.entries(DISPLAY_MAP as Record<string, DisplayEntry>)
  .filter(([kind]) => kind.startsWith("view."))
  .map(([kind, entry]) => ({ id: kind.slice("view.".length), place: entry.place, surface: entry.surface }));

describe("the places of the interface", () => {
  it("are seven, fixed, each named once", () => {
    expect(DISPLAY_PLACES.map((place) => place.id)).toEqual(["left-rail", "conversation", "right-panel", "library", "settings", "notifications", "menu-bar"]);
    for (const place of DISPLAY_PLACES) {
      expect(place.name.length, place.id).toBeGreaterThan(0);
      expect(place.holds.length, place.id).toBeGreaterThan(0);
      expect(displayPlace(place.id)).toBe(place);
    }
    expect(isDisplayPlace("right-panel")).toBe(true);
    expect(isDisplayPlace("activity")).toBe(false);
    expect(displayPlace("dock")).toBeNull();
  });

  it("hold every view of the display map: each declares one of the seven", () => {
    expect(mapViews.length).toBeGreaterThan(10);
    expect(viewPlaceProblems(mapViews)).toEqual([]);
  });

  it("fail a view that declares no place, or one that is not a place", () => {
    expect(viewPlaceProblems([{ id: "story", place: "right-panel" }, { id: "ticker" }, { id: "banner", place: "top-bar" }, { id: "area", place: "activity" }])).toEqual([
      "ticker: a view declares its place",
      'banner: "top-bar" is not a place (left-rail, conversation, right-panel, library, settings, notifications, menu-bar)',
      'area: "activity" is not a place (left-rail, conversation, right-panel, library, settings, notifications, menu-bar)',
    ]);
  });

  it("register a right-panel view in exactly one area of the panel, and nothing in the panel that is not one", () => {
    expect(isDisplayPlace(PANEL_DISPLAY_PLACE)).toBe(true);
    const registered: string[] = PANEL_PLACES.flatMap((area) => [...area.views]);
    expect(new Set(registered).size).toBe(registered.length);
    expect([...registered].sort()).toEqual(mapViews.filter((view) => view.place === PANEL_DISPLAY_PLACE).map((view) => view.id).sort());
    for (const area of PANEL_PLACES) {
      for (const id of area.views) expect(mapViews.find((view) => view.id === id)?.surface, id).toBe(area.id);
    }
    expect(firstPartyViews().map((view) => view.id).sort()).toEqual([...registered].sort());
  });

  it("put a plugin's view in the right panel only: its areas are the panel's", () => {
    expect(PLUGIN_VIEW_DISPLAY_PLACE).toBe(PANEL_DISPLAY_PLACE);
    expect([...PLUGIN_VIEW_PLACES]).toEqual(PANEL_PLACES.map((area) => area.id));
  });

  it("give every view a pre-installed view plugin contributes a declared place, without the manifest repeating it", () => {
    const contributed = PREINSTALLED_PLUGINS.filter((plugin) => plugin.kind === "view").flatMap((plugin) => (plugin.views ?? []).map((id) => ({ plugin: plugin.id, id })));
    expect(contributed.length).toBeGreaterThan(0);
    for (const { plugin, id } of contributed) {
      const view = mapViews.find((entry) => entry.id === id);
      expect(view, `${plugin}: ${id} is a view of the display map`).toBeDefined();
      expect(viewPlaceProblems([view!]), `${plugin}: ${id}`).toEqual([]);
    }
    for (const plugin of PREINSTALLED_PLUGINS) expect(Object.hasOwn(plugin, "place"), plugin.id).toBe(false);
  });
});
