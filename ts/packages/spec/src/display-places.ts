// The places of the interface: the seven fixed spots where something can be shown, the same on the web and the Mac.
// A view is shown in exactly one of them and says which. Keep this module free of imports, so any host can embed it.

/** One place of the interface. `holds` says what is shown there. */
export type DisplayPlaceEntry = { id: string; name: string; holds: string };

/** The seven places, in reading order. A new place needs an owner decision; a view never invents one. */
export const DISPLAY_PLACES = [
  { id: "left-rail", name: "Left rail", holds: "Navigation and the list of sessions, each row a title and one state mark." },
  { id: "conversation", name: "Conversation", holds: "A session's messages and the cards that ask the person to confirm or answer." },
  { id: "right-panel", name: "Right panel", holds: "The session overview and the detail it opens: Story, Background tasks, Code, Files, the browser." },
  { id: "library", name: "Library and Files", holds: "The workspace's files, artifacts and skills." },
  { id: "settings", name: "Settings", holds: "The workspace's and the person's settings, plugins among them." },
  { id: "notifications", name: "Notifications", holds: "What happened while the person was elsewhere, and what needs them." },
  { id: "menu-bar", name: "Mac menu bar", holds: "The Mac's menu-bar item: status and quick actions outside the window." },
] as const satisfies readonly DisplayPlaceEntry[];

/** The id of a place. */
export type DisplayPlace = (typeof DISPLAY_PLACES)[number]["id"];

export function isDisplayPlace(value: unknown): value is DisplayPlace {
  return typeof value === "string" && DISPLAY_PLACES.some((place) => place.id === value);
}

/** The place of an id, or null. */
export function displayPlace(id: string): DisplayPlaceEntry | null {
  return DISPLAY_PLACES.find((place) => place.id === id) ?? null;
}

/** Every view that declares no place or one that is not a place, one line each; empty when each is in a declared place. */
export function viewPlaceProblems(views: readonly { id: string; place?: unknown }[]): string[] {
  return views.flatMap((view) => {
    if (view.place === undefined) return [`${view.id}: a view declares its place`];
    return isDisplayPlace(view.place) ? [] : [`${view.id}: ${JSON.stringify(view.place)} is not a place (${DISPLAY_PLACES.map((place) => place.id).join(", ")})`];
  });
}
