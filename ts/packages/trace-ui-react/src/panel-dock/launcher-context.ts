// What the New tab offers and how it acts. Provided by PanelDock, which owns
// the hidden and opt-in tools; read by the New tab panel.

"use client";

import {createContext, useContext} from "react";
import type {LucideIcon} from "lucide-react";

/** One tool the New tab can open: an opt-in tool not yet added, or a tab the reader put away (`closed`). */
export type LauncherTool = {id: string; label: string; Icon: LucideIcon; shortcut?: string; closed?: boolean};

export type DockLauncher = {
  tools: readonly LauncherTool[];
  /** Open the tool in place of the New tab; the host puts the New tab away. */
  openTool: (id: string) => void;
  /** Put the New tab away behind a page it just opened. */
  closeLauncher: () => void;
};

const LauncherCtx = createContext<DockLauncher | null>(null);

export const DockLauncherProvider = LauncherCtx.Provider;

/** The dock's launcher, or null outside a PanelDock. */
export function useDockLauncher(): DockLauncher | null {
  return useContext(LauncherCtx);
}

/** Module id of the New tab. */
export const NEW_TAB_ID = "new-tab";

/** Shortcut labels the New tab shows, keyed by module id (same keys as Codex). */
export const TOOL_SHORTCUTS: Readonly<Record<string, string>> = {
  diffstat: "⌃⇧G",
  "side-chat": "⌥⌘S",
  terminal: "⌃`",
};

/**
 * How a view moves the panel between its two levels: the overview, and the detail a row of it opens. Provided by
 * PanelDock when its host names an overview; null where the panel has no overview.
 */
export type DockNavigation = {
  /** The overview's module id. */
  overviewId: string;
  /** The views the panel can open right now, each by its module id and its word. */
  views: readonly {id: string; label: string; group?: string; groupLabel?: string}[];
  /** Opens a detail view, optionally on one call or one path. */
  open: (id: string, focus?: {callId?: string; path?: string}) => void;
  /** Returns to the overview. */
  back: () => void;
};

const NavigationCtx = createContext<DockNavigation | null>(null);

export const DockNavigationProvider = NavigationCtx.Provider;

/** The panel's two-level navigation, or null outside a panel that has an overview. */
export function useDockNavigation(): DockNavigation | null {
  return useContext(NavigationCtx);
}

/**
 * The panel's own controls, for a view that draws the panel's one header row itself (a module with `ownsHeader`, the
 * browser's toolbar): the way back to the overview (null where the panel has none), expand, and the panel's close.
 */
export type DockChrome = {
  back: (() => void) | null;
  fullscreen: boolean;
  toggleFullscreen: () => void;
  close: () => void;
};

const ChromeCtx = createContext<DockChrome | null>(null);

export const DockChromeProvider = ChromeCtx.Provider;

/** The panel's controls for a view that owns the header row, or null when the panel draws its own header. */
export function useDockChrome(): DockChrome | null {
  return useContext(ChromeCtx);
}
