"use client";

// Panel-dock selection store: which tab is open, with toggle semantics.
//
// Design: pure reducer (dockReducer) + thin React wrapper (usePanelDockStore).
// Separating the reducer from the hook keeps the state logic independently
// testable in a node vitest environment without @testing-library/react.
// The package barrel reaches server components too, so the hooks here are
// marked client-only where they live rather than at every importer.

import {useCallback, useEffect, useReducer, useRef, useState} from "react";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type DockSelection = {
  /** Module id of the open tab, or null when the dock is closed. */
  activeModuleId: string | null;
  /** Exact tool call requested by an inline renderer, if any. */
  focusedCallId: string | null;
  /** File within the focused call to select, when the call touched several. */
  focusedPath?: string | null;
  /** Monotonic identity for every open request, including repeats of one call. */
  focusRequestId: number;
};

export type PanelDockStore = DockSelection & {
  /** SET_ACTIVE with toggle semantics: same id closes, new id switches. */
  setActiveModule: (id: string | null) => void;
  /** Open without toggle semantics and bind the originating trace call. */
  openResource: (id: string, focusCallId?: string, control?: HTMLElement, focusPath?: string) => void;
};

// ---------------------------------------------------------------------------
// Pure reducer — testable without React or a DOM environment
// ---------------------------------------------------------------------------

export type DockAction =
  | {type: "SET_ACTIVE"; id: string | null}
  | {type: "OPEN_RESOURCE"; id: string; focusCallId?: string; focusPath?: string};

/** Initial state: dock closed. */
export const initialDockState: DockSelection = {
  activeModuleId: null,
  focusedCallId: null,
  focusRequestId: 0,
};

/**
 * Pure reducer for panel dock selection state.
 *
 * SET_ACTIVE opens the named tab; re-clicking the active tab toggles closed.
 */
export function dockReducer(state: DockSelection, action: DockAction): DockSelection {
  switch (action.type) {
    case "SET_ACTIVE":
      // Toggle: clicking the current tab collapses the dock.
      if (action.id === state.activeModuleId) {
        return {...state, activeModuleId: null, focusedCallId: null, focusedPath: null};
      }
      return {...state, activeModuleId: action.id, focusedCallId: null, focusedPath: null};
    case "OPEN_RESOURCE":
      return {
        activeModuleId: action.id,
        focusedCallId: action.focusCallId ?? null,
        focusedPath: action.focusPath ?? null,
        focusRequestId: state.focusRequestId + 1,
      };
    default:
      return state;
  }
}

// ---------------------------------------------------------------------------
// React hook — thin wrapper around the pure reducer
// ---------------------------------------------------------------------------

/**
 * Creates and owns the dock's tab-selection state. Mount once per dock host
 * and pass the result into PanelDock.
 */
export function usePanelDockStore(): PanelDockStore {
  const [state, dispatch] = useReducer(dockReducer, initialDockState);
  const invokingControl = useRef<HTMLElement | null>(null);
  // Inline docks hide the transcript on phones; their frame is not a modal
  // and does not own return focus. Restore after the host reveals the caller.
  useEffect(() => {
    if (state.activeModuleId !== null) return;
    const control = invokingControl.current;
    invokingControl.current = null;
    if (control?.isConnected) control.focus({preventScroll: true});
  }, [state.activeModuleId]);

  const setActiveModule = useCallback((id: string | null) => {
    dispatch({type: "SET_ACTIVE", id});
  }, []);

  const openResource = useCallback((id: string, focusCallId?: string, control?: HTMLElement, focusPath?: string) => {
    invokingControl.current = control ?? null;
    dispatch({type: "OPEN_RESOURCE", id, focusCallId, focusPath});
  }, []);

  return {
    ...state,
    setActiveModule,
    openResource,
  };
}

// ---------------------------------------------------------------------------
// DockVisibility — per-host module show/hide persisted in localStorage
// ---------------------------------------------------------------------------

export const DOCK_VISIBILITY_STORAGE_KEY = "panel-dock-visible-modules";
/** Opt-in tools the reader has added through the strip's `+`. An opt-in tool
 *  is hidden until it appears here, so a session that never asks for one pays
 *  nothing for it — no tab, no panel code, no request. */
export const DOCK_ADDED_TOOLS_STORAGE_KEY = "panel-dock-added-tools";
/** Fired on `window` by `revealDockModule`; every mounted `useDockVisibility`
 *  restores the named module, so a surface that promises a tab can keep the
 *  promise without owning the preference. */
export const DOCK_REVEAL_EVENT = "panel-dock:reveal-module";

/**
 * Ask the dock to show a module the person may have put away. A caller that
 * opens a module by id (the API tab from a column, say) would otherwise land
 * on "Panel hidden" when the persisted preference excludes it.
 */
export function revealDockModule(id: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<string>(DOCK_REVEAL_EVENT, { detail: id }));
}

/**
 * Read the set of module ids the user has hidden.
 * Returns null when nothing is stored (show-all default).
 * Gracefully handles SSR, private browsing, and storage quota errors.
 *
 * Accepts an optional storage override (useful in tests). When omitted, falls
 * back to localStorage — but never uses localStorage as a default parameter,
 * because default parameters are evaluated at call time and throw ReferenceError
 * during Next.js server rendering where window/localStorage are undefined.
 */
export function readDockVisibility(
  store?: Pick<Storage, "getItem">,
  key: string = DOCK_VISIBILITY_STORAGE_KEY,
): Set<string> | null {
  try {
    const s = store ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!s) return null;
    const raw = s.getItem(key);
    if (raw == null) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return new Set<string>(parsed.filter((v): v is string => typeof v === "string"));
  } catch {
    return null;
  }
}

/**
 * Persist the set of hidden module ids to localStorage.
 * Silently swallows storage errors (SSR, private mode, quota exceeded).
 */
export function writeDockVisibility(
  hiddenIds: Set<string>,
  store?: Pick<Storage, "setItem">,
  key: string = DOCK_VISIBILITY_STORAGE_KEY,
): void {
  try {
    const s = store ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!s) return;
    s.setItem(key, JSON.stringify([...hiddenIds]));
  } catch {
    // ignore
  }
}

/**
 * Compute the list of visible module ids.
 * Returns null when all modules are visible (show-all), or a filtered
 * array when one or more are hidden.
 */
export function computeVisibleIds(
  allModuleIds: readonly string[],
  hiddenIds: ReadonlySet<string>,
): readonly string[] | null {
  if (hiddenIds.size === 0) return null;
  return allModuleIds.filter((id) => !hiddenIds.has(id));
}

const NO_OPT_IN: ReadonlySet<string> = new Set<string>();

export type DockVisibility = {
  /** null = show all; array = filtered list of visible module ids. */
  visibleIds: readonly string[] | null;
  /** Hide a module tab in this mounted host. */
  hideModule: (id: string) => void;
  /** Show a previously hidden module tab in this mounted host. */
  showModule: (id: string) => void;
};

/**
 * Manages module visibility for this mounted host; choices do not persist across mounts.
 *
 * Pass visibleIds into PanelDock.visibleToolIds and onHideTab into
 * PanelDock.onHideTab to wire the full configurable-tab experience.
 */
export function useDockVisibility(
  allModuleIds: readonly string[],
  groupIds?: ReadonlyMap<string, string>,
  optInIds: ReadonlySet<string> = NO_OPT_IN,
): DockVisibility {
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set<string>());
  const [addedIds, setAddedIds] = useState<Set<string>>(() => new Set<string>());

  // Adding and removing an opt-in tool is session-memory only.
  const setAdded = useCallback((id: string, added: boolean) => {
    setAddedIds((prev) => {
      if (prev.has(id) === added) return prev;
      const next = new Set(prev);
      if (added) next.add(id); else next.delete(id);
      return next;
    });
  }, []);

  const hideModule = useCallback((id: string) => {
    if (optInIds.has(id)) { setAdded(id, false); return; }
    setHiddenIds((prev) => {
      const next = new Set(prev);
      next.add(groupIds?.get(id) ?? id);
      return next;
    });
  }, [groupIds, optInIds, setAdded]);

  const showModule = useCallback((id: string) => {
    if (optInIds.has(id)) { setAdded(id, true); return; }
    setHiddenIds((prev) => {
      const next = new Set(prev);
      const group = groupIds?.get(id);
      next.delete(group ?? id);
      if (group) for (const [member, memberGroup] of groupIds!) {
        if (memberGroup === group) next.delete(member);
      }
      return next;
    });
  }, [groupIds, optInIds, setAdded]);

  useEffect(() => {
    const onReveal = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (typeof id === "string") showModule(id);
    };
    window.addEventListener(DOCK_REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(DOCK_REVEAL_EVENT, onReveal);
  }, [showModule]);

  // A legacy hidden member hides its entire group until explicitly restored.
  const hiddenGroups = new Set([...hiddenIds].map((id) => groupIds?.get(id) ?? id));
  for (const id of optInIds) if (!addedIds.has(id)) hiddenGroups.add(id);
  // An opt-in tool not yet added stays hidden even inside a group whose other views show: adding is per tool.
  const visibleIds = hiddenGroups.size === 0 ? null : allModuleIds.filter((id) =>
    !hiddenGroups.has(groupIds?.get(id) ?? id) && !(optInIds.has(id) && !addedIds.has(id)));
  return {visibleIds, hideModule, showModule};
}
