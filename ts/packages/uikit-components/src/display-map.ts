/**
 * How each kind of content is shown: its icon, its word, the verb that opens
 * it and where it opens. The concepts underneath only say what a thing is
 * (`file.sheet`, `view.browser`); this one table decides how it looks, on the
 * web and on the Mac. No imports: desktop/ui/scripts/sync-web-display-map.js
 * copies this file to the Mac.
 */

/** A place in the right panel, in strip order. Files and documents open in Preview. */
export type DisplaySurface = "preview" | "activity" | "code" | "screen" | "notes";

/** The verb that opens a kind of content. */
export type DisplayVerb = "Open" | "Review";

/** The place of the interface every view of this table is shown in (`DISPLAY_PLACES` in @agent/spec/display-places). */
export const PANEL_DISPLAY_PLACE = "right-panel";

/**
 * How one kind of content is shown. `icon` names a glyph in the lucide set both apps draw. `show` is the kind an
 * agent's explicit `show` names to open this view (`SHOW_KINDS` in @agent/spec/session-show; a test holds the two
 * equal), absent for a view only a person opens. A view declares the `place` of the interface it is shown in, one of
 * the seven in @agent/spec/display-places (a test fails on a view outside them); `surface` is its area within the
 * right panel.
 */
export type DisplayEntry = { label: string; icon: string; verb: DisplayVerb; surface: DisplaySurface; show?: string; place?: string };

const file = (label: string, icon: string): DisplayEntry => ({ label, icon, verb: "Open", surface: "preview" });
const view = (label: string, icon: string, surface: DisplaySurface, { verb = "Open", show }: { verb?: DisplayVerb; show?: string } = {}): DisplayEntry =>
  ({ label, icon, verb, surface, ...(show ? { show } : {}), place: PANEL_DISPLAY_PLACE });

/** The one table from content kind to icon, verb and surface. */
export const DISPLAY_MAP = {
  "file.document": file("Document", "lucide-file-text"),
  "file.page": file("Page", "lucide-globe"),
  "file.pdf": file("PDF", "lucide-file-text"),
  "file.word": file("Word document", "lucide-file-text"),
  "file.markdown": file("Markdown", "lucide-file-text"),
  "file.text": file("Text", "lucide-file-text"),
  "file.sheet": file("Spreadsheet", "lucide-file-spreadsheet"),
  "file.slides": file("Presentation", "lucide-presentation"),
  "file.image": file("Image", "lucide-image"),
  "file.video": file("Video", "lucide-video"),
  "file.audio": file("Audio", "lucide-audio-lines"),
  "file.code": file("Code", "lucide-file-code"),
  "file.archive": file("Archive", "lucide-file-archive"),
  "file.meeting": file("Meeting note", "lucide-file-text"),
  "file.upload": file("Upload", "lucide-file-text"),
  "file.design": file("Design system", "lucide-palette"),
  "file.published": file("Published by an agent", "lucide-globe"),
  "view.pdf": view("PDF", "lucide-file-text", "preview"),
  "view.status-update": view("Summary", "lucide-activity", "activity", { show: "status_update" }),
  "view.subagents": view("Background tasks", "lucide-bot", "activity", { show: "background_tasks" }),
  "view.task-story": view("Story", "lucide-history", "activity", { show: "story" }),
  "view.schedules": view("Automations", "lucide-clock-3", "activity", { show: "schedules" }),
  "view.scheduled": view("Scheduled", "lucide-clock-3", "activity"),
  "view.api": view("API", "lucide-braces", "activity"),
  "view.code": view("Code", "lucide-code-xml", "code"),
  "view.diffstat": view("Changes", "lucide-file-diff", "code", { show: "changes" }),
  "view.git": view("Repository", "lucide-git-branch", "code"),
  "view.pr": view("Code Review", "lucide-git-pull-request", "code", { verb: "Review", show: "pull_request" }),
  "view.files": view("Folder", "lucide-folder", "code"),
  "view.task-files": view("Shared files", "lucide-folder", "preview", { show: "files" }),
  "view.browser": view("Browser", "lucide-globe", "screen", { show: "browser" }),
  "view.computer": view("Computer", "lucide-monitor", "screen"),
  "view.notes": view("Notes", "lucide-sticky-note", "notes", { show: "notes" }),
  "view.side-chat": view("Side chat", "lucide-messages-square", "notes"),
  "view.terminal": view("Terminal", "lucide-terminal", "code"),
} as const satisfies Record<string, DisplayEntry>;

/** A kind of content the table knows. */
export type DisplayKind = keyof typeof DISPLAY_MAP;

/** How a kind of content is shown. */
export function displayEntry(kind: DisplayKind): DisplayEntry {
  return DISPLAY_MAP[kind];
}

/**
 * Which view an agent's `show` opens for each kind that is not a document, read off the table above. A kind maps to
 * exactly one view; a view nested in another one's tab on a host (the Mac's Code tab holds Changes, Repository and
 * Code Review) is still named by its own id here, and the host finds the tab that holds it.
 */
export const SHOW_VIEWS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(DISPLAY_MAP as Record<string, DisplayEntry>).flatMap(([kind, entry]) => (entry.show ? [[entry.show, kind.slice("view.".length)]] : [])),
);

/** The right panel's five fixed places, in strip order, and the views each holds. Code holds the code itself, its
 *  changes, the repository and the pull request's review in one area. */
export const PANEL_PLACES = [
  { id: "preview", title: "Preview", icon: "lucide-file-text", views: ["pdf", "task-files"] },
  { id: "activity", title: "Activity", icon: "lucide-history", views: ["status-update", "subagents", "task-story", "schedules", "scheduled", "api"] },
  { id: "code", title: "Code", icon: "lucide-code-xml", views: ["code", "diffstat", "git", "pr", "files", "terminal"] },
  { id: "screen", title: "Screen", icon: "lucide-monitor", views: ["browser", "computer"] },
  { id: "notes", title: "Notes", icon: "lucide-sticky-note", views: ["notes", "side-chat"] },
] as const;

/**
 * The panel's places as the workspace's installed view plugins leave them. Story, Background tasks, the Status board,
 * Code (Code, Changes, Repository, Code Review) and Files (Folder, Shared files) are pre-installed view plugins
 * (@agent/spec/preinstalled-plugins); `off` names the views of those the workspace switched off or uninstalled
 * (`viewsOff` there), and they leave their places. Every other view is the host's own and stays.
 */
export function installedPlaces(off: readonly string[]): { id: string; title: string; icon: string; views: readonly string[] }[] {
  return PANEL_PLACES.map((place) => ({ ...place, views: place.views.filter((id) => !off.includes(id)) }));
}

/**
 * A list of views grouped under the panel's places, in place order, as the New tab lists them on the web and the Mac:
 * each place that holds one of `items` with its word, then the items no place holds (a plugin's view) with `title`
 * null. An item is read by its view id.
 */
export function byPlace<T extends { id: string }>(items: readonly T[]): { place: string | null; title: string | null; items: T[] }[] {
  const placeOf = (id: string) => PANEL_PLACES.find((place) => (place.views as readonly string[]).includes(id))?.id ?? null;
  const groups: { place: string | null; title: string | null; items: T[] }[] = PANEL_PLACES.map((place) => ({ place: place.id as string | null, title: place.title as string | null, items: items.filter((item) => placeOf(item.id) === place.id) }));
  groups.push({ place: null, title: null, items: items.filter((item) => placeOf(item.id) === null) });
  return groups.filter((group) => group.items.length > 0);
}

/** One entry of a place's view selector: a view id of this table with its word and glyph. */
export type PlaceView = { id: string; label: string; icon: string };

/**
 * The one view selector a place draws, in the table's order, over the views this surface offers there: each by its
 * id, word and glyph. Web and Mac both draw the Code area's single row of views (Code, Changes, Repository, Code
 * Review, Folder) from it, so the area is named once on the strip and its modes once beneath it.
 */
export function placeViews(place: string, offered: readonly string[]): PlaceView[] {
  const views: readonly string[] = PANEL_PLACES.find((entry) => entry.id === place)?.views ?? [];
  return views.filter((id) => offered.includes(id)).map((id) => {
    const entry = (DISPLAY_MAP as Record<string, DisplayEntry>)[`view.${id}`];
    return { id, label: entry?.label ?? id, icon: entry?.icon ?? "lucide-panel-right" };
  });
}

/**
 * The built-in panel views as entries of the one view catalog (F27): each view of each place with its word, the same
 * shape a plugin's view contribution resolves to (`resolveViewCatalog` in @agent/spec/plugin-view). A plugin view
 * that `replaces` one of these ids stands in for it under the same contract.
 */
export function firstPartyViews(): { id: string; title: string; place: DisplaySurface }[] {
  return PANEL_PLACES.flatMap((place) => place.views.map((id) => ({ id, title: (DISPLAY_MAP as Record<string, DisplayEntry>)[`view.${id}`]?.label ?? id, place: place.id })));
}
