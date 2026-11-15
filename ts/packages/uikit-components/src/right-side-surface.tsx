"use client";

// Right-side surface primitives ported from tyny's RightSideSurface.tsx.
// Adapted for AgentSky tokens (bg-panel, border-line, text-ink, --sidebar-width)
// and stripped of next-intl i18n. Logic is verbatim from the tyny source
// (2026-08-25 snapshot) so any future tyny improvement can be back-ported
// by diffing against the origin.

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "./utils";

/** Min / max width (px) for user-resized floating panels. */
const RESIZE_MIN_PX = 480;
const RESIZE_MAX_PX = 1600;

/**
 * Pure keyboard-step calculation for the panel resize handle.
 * Returns the next width in px, or `null` for a no-op (state unchanged).
 * Exported for unit testing; the hook uses this logic inline.
 *
 * Direction-reversal guard: when the base width is outside [minPx, maxPx],
 * applying a raw delta then clamping would change the gesture direction.
 * Treat the boundary as a hard stop:
 *   - base > maxPx + ArrowLeft (grow)   → null (no-op)
 *   - base > maxPx + ArrowRight (shrink) → maxPx
 *   - base < minPx + ArrowRight (shrink) → null (no-op)
 *   - base < minPx + ArrowLeft (grow)   → minPx
 */
export function computeKeyboardStep(
  current: number | null,
  naturalWidth: number | null,
  key: "ArrowLeft" | "ArrowRight",
  minPx: number = RESIZE_MIN_PX,
  maxPx: number = RESIZE_MAX_PX,
  stepPx: number = 16,
): number | null {
  const base = current ?? naturalWidth ?? minPx;
  if (base > maxPx) {
    if (key === "ArrowLeft") return null; // grow: no-op
    return maxPx; // shrink: snap to max
  }
  if (base < minPx) {
    if (key === "ArrowRight") return null; // shrink: no-op
    return minPx; // grow: snap to min
  }
  const delta = key === "ArrowLeft" ? stepPx : -stepPx;
  return Math.min(maxPx, Math.max(minPx, base + delta));
}

/**
 * Pure drag-move width calculation.
 * Returns the next width in px, or `null` for a no-op.
 * Exported for unit testing; the hook uses this logic inline.
 *
 * Direction-reversal guards — two symmetric cases:
 *
 * Below-min: panel starts below `minPx` AND pointer is still below `minPx`
 * (a shrink drag) → null. The min-clamp would otherwise grow the panel.
 *
 * Above-max: panel starts above `maxPx` AND pointer is still above `maxPx`
 * (a grow drag) → null. The max-clamp would otherwise shrink the panel.
 *
 * In both cases the guard fires only while pointer stays in the out-of-range
 * territory. Once the pointer crosses the boundary the update proceeds with
 * normal clamping — the panel snaps into the controllable range.
 */
export function computeDragWidth(
  rawWidth: number,
  startNaturalWidth: number,
  minPx: number = RESIZE_MIN_PX,
  maxPx: number = RESIZE_MAX_PX,
): number | null {
  if (startNaturalWidth < minPx && rawWidth < minPx) return null;
  if (startNaturalWidth > maxPx && rawWidth > maxPx) return null;
  return Math.min(maxPx, Math.max(minPx, rawWidth));
}

const NESTED_ESCAPE_LAYER_SELECTOR = [
  '[data-slot="dialog-content"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-escape-layer="true"]',
].join(",");

/**
 * True when a nested layer is on screen — mounted AND visible.
 *
 * A closed ds Dialog stays in the DOM as `[data-slot="dialog-content"]` with
 * `hidden` set, so a bare `querySelector` reports a layer that no one can see.
 * Measured on production tycoon.us 2026-08-06: the Connectors dialog is mounted
 * hidden on the Tasks route, which meant every surface asking this question got
 * "yes, a layer owns Escape" for the entire session.
 */
function nestedLayerVisible(): boolean {
  for (const el of document.querySelectorAll<HTMLElement>(NESTED_ESCAPE_LAYER_SELECTOR)) {
    if (el.hidden) continue;
    if (el.getAttribute("data-state") === "closed") continue;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") continue;
    return true;
  }
  return false;
}

/**
 * True when Escape belongs to a child interaction layer rather than the
 * workspace surface behind it. Mounted menus/listboxes are included even when
 * focus remains on their trigger — but only while they are actually on screen.
 */
export function escapeBelongsToNestedLayer(event: KeyboardEvent): boolean {
  if (event.defaultPrevented) return true;
  const target = event.target;
  if (target instanceof Element && target.closest(NESTED_ESCAPE_LAYER_SELECTOR)) {
    return true;
  }
  return nestedLayerVisible();
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex=\"-1\"])",
  // iframe is a focusable browsing context; include it so Tab can enter the
  // embedded preview naturally. The focusin listener catches any escape from
  // inside the iframe back to the parent document.
  "iframe",
].join(",");

// Module-level stacks mirror tyny: all surfaces on the page share one overflow
// lock / focus-trap stack so nested surfaces always unwind correctly.
const mobileSurfaceStack: HTMLElement[] = [];
let bodyOverflowBeforeMobileSurface = "";

/**
 * When the viewport is ≤ 767 px, adds body.overflow lock and a focus trap so
 * the panel behaves as a fullscreen overlay on phones. Returns the boolean so
 * callers can set aria-modal accordingly.
 *
 * @param mounted - Pass false when the aside element is not currently in the
 *   DOM (e.g. the parent conditionally returns null). Defaults to true. This
 *   ensures the effect re-runs and cleans up when the aside disappears without
 *   the media-query state changing.
 */
export function useMobileFullscreenSurface(
  asideRef: React.RefObject<HTMLElement | null>,
  mounted = true,
): boolean {
  const [mobileFullscreen, setMobileFullscreen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(max-width: 767px)");
    const update = () => setMobileFullscreen(query.matches);
    update();
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", update);
      return () => query.removeEventListener("change", update);
    }
    // Legacy Safari fallback
    query.addListener(update);
    return () => query.removeListener(update);
  }, []);

  useEffect(() => {
    if (!mobileFullscreen || !mounted || typeof document === "undefined") return;
    const surface = asideRef.current;
    if (!surface) return;

    const returnFocusTo =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (mobileSurfaceStack.length === 0) {
      bodyOverflowBeforeMobileSurface = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    mobileSurfaceStack.push(surface);
    surface.focus({ preventScroll: true });

    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      if (mobileSurfaceStack.at(-1) !== surface) return;
      // Defer to the topmost transient overlay's own focus trap (Radix popper,
      // alertdialog, menu, listbox, or open Radix dialog). Checking only for
      // open overlays avoids false-positives from dialog nodes that remain
      // mounted while closed (e.g. with keepMounted / SSR pre-render patterns).
      if (transientOverlayOpen(surface)) return;
      // Exclude CSS-hidden elements (e.g. the resize handle hidden via Tailwind
      // `hidden md:flex`) — getComputedStyle is required because `el.hidden`
      // only reflects the HTML `hidden` attribute, not CSS visibility.
      const focusable = [...surface.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
        (el) => {
          if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
          const style = window.getComputedStyle(el);
          return style.display !== "none" && style.visibility !== "hidden";
        },
      );
      if (focusable.length === 0) {
        event.preventDefault();
        surface.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0]!;
      const last = focusable.at(-1)!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (!surface.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    };
    // Cross-document-safe focus containment. The keydown listener above handles
    // Tab cycling between known focusable elements, but it never fires while
    // focus is inside a nested iframe document — Tab events within an iframe
    // stay in that browsing context until focus exits. The focusin listener
    // below catches that exit: when the browser moves focus to a parent-document
    // element outside the surface (i.e. after the user Tabs past the last iframe
    // focusable), we redirect back to the first panel element.
    const trapFocusIn = (event: FocusEvent) => {
      if (mobileSurfaceStack.at(-1) !== surface) return;
      if (transientOverlayOpen(surface)) return;
      const target = event.target;
      if (target instanceof Node && surface.contains(target)) return;
      // Focus escaped outside the modal — redirect to first focusable.
      const focusable = [...surface.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
        (el) => {
          if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
          const style = window.getComputedStyle(el);
          return style.display !== "none" && style.visibility !== "hidden";
        },
      );
      (focusable[0] ?? surface).focus({ preventScroll: true });
    };

    document.addEventListener("keydown", trapFocus);
    document.addEventListener("focusin", trapFocusIn);

    return () => {
      document.removeEventListener("keydown", trapFocus);
      document.removeEventListener("focusin", trapFocusIn);
      const stackIndex = mobileSurfaceStack.lastIndexOf(surface);
      if (stackIndex >= 0) mobileSurfaceStack.splice(stackIndex, 1);
      if (mobileSurfaceStack.length === 0) {
        document.body.style.overflow = bodyOverflowBeforeMobileSurface;
      }
      if (returnFocusTo?.isConnected) returnFocusTo.focus({ preventScroll: true });
    };
  }, [asideRef, mobileFullscreen, mounted]);

  return mobileFullscreen;
}

// Floating-panel stack — Escape belongs to the topmost open panel only.
let openFloatingPanels = 0;
const floatingPanelStack: symbol[] = [];

function transientOverlayOpen(surface?: HTMLElement): boolean {
  // All selectors must guard against force-mounted closed instances. Radix
  // components can keep their DOM nodes while data-state="closed", so a bare
  // attribute selector produces false positives. Selectors with explicit
  // [data-state="open"] are safe; popper wrappers are portaled but can be
  // force-mounted, so we iterate and check visibility explicitly.
  const openStateQuery = [
    '[data-state="open"][role="alertdialog"]',
    '[data-state="open"][role="menu"]',
    '[data-state="open"][role="listbox"]',
    '[data-state="open"][role="dialog"][data-slot="dialog-content"]',
  ].join(",");
  if (document.querySelector(openStateQuery)) return true;
  // Base UI marks an open popup with data-open, not data-state. Its menu,
  // select and popover popups are portaled outside the surface and take focus
  // on open; missing them made the trap pull focus back and close the popup.
  // An open dialog that hosts the surface is not an overlay above it.
  for (const popup of document.querySelectorAll<HTMLElement>(
    '[data-open]:is([role="menu"],[role="listbox"],[role="dialog"],[role="alertdialog"])',
  )) {
    if (surface && popup.contains(surface)) continue;
    return true;
  }
  for (const wrapper of document.querySelectorAll<HTMLElement>(
    "[data-radix-popper-content-wrapper]",
  )) {
    if (wrapper.hidden) continue;
    const style = window.getComputedStyle(wrapper);
    if (style.display === "none" || style.visibility === "hidden") continue;
    // The wrapper itself carries no data-state; its child content does.
    // A force-mounted but closed popper has a visible wrapper yet only
    // data-state="closed" children — only report open when a child is open.
    if (!wrapper.querySelector('[data-state="open"]')) continue;
    return true;
  }
  return false;
}

type SurfaceSize = "narrow" | "default" | "comfortable" | "wide" | "focus" | "full" | "half" | "dock";

function widthClass(size: SurfaceSize): string {
  if (size === "full") return "md:w-full";
  // "half" — a 50/50 split of the content area (viewport minus the left rail).
  if (size === "half") return "md:w-[calc((100vw-var(--sidebar-width))/2)]";
  // "focus" — preserves enough list context to read as a workspace split rather
  // than replacing the entire route. The 360px reserve keeps the behind surface
  // legible (160px produced a two-chars-per-line column per 2026-08-14 feedback).
  if (size === "focus") return "md:w-[min(1520px,calc(100vw-var(--sidebar-width)-360px))]";
  if (size === "wide") return "md:w-[min(1120px,calc(100vw-var(--sidebar-width)-32px))] xl:w-[min(1120px,72vw)]";
  if (size === "comfortable") return "md:w-[min(880px,calc(100vw-var(--sidebar-width)-40px))] xl:w-[min(880px,54vw)]";
  // "narrow" — a companion beside the conversation, not a second half of the
  // window. The dock reads one thing at a time (a diff, a browser frame, a
  // task list) and it sits next to a transcript that is still the subject;
  // at the 760px default it took 48vw and the reading column gave way to it
  // (chairman, 2026-09-03: “dock 默认收起且窄”). 520px still shows a unified
  // diff at the transcript's own size, and the drag handle above persists
  // anything wider the reader chooses.
  if (size === "narrow") return "md:w-[min(520px,calc(100vw-var(--sidebar-width)-48px))] xl:w-[min(520px,34vw)]";
  // "dock" — the panel-dock size. The redesign removed dock auto-open, so a
  // 760px default would swallow a third of a wide viewport for one tab. 520px
  // still shows a unified diff at the transcript's own size; the cap is larger
  // than "narrow" (34vw) because the dock carries a file list plus the diff,
  // so it needs a little more width to read both. The drag handle persists
  // anything wider the reader chooses.
  if (size === "dock") return "md:w-[min(520px,calc(100vw-var(--sidebar-width)-48px))] xl:w-[min(520px,40vw)]";
  return "md:w-[min(760px,calc(100vw-var(--sidebar-width)-48px))] xl:w-[min(760px,48vw)]";
}

function deriveResizeStorageKey(ariaLabel: string): string {
  return `agentsky.right-side.${ariaLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}.width`;
}

function hasVisibleTravel(minPx: number, maxPx: number): boolean {
  return maxPx - minPx >= 1;
}

/**
 * Shared drag-to-resize behavior for right-anchored panels. Drag the left
 * edge, double-click to reset, width persisted per `storageKey`.
 *
 * Returns `canResize`: true only when `resizable` is set and the bounds leave
 * at least a pixel of travel. Render the PanelResizeHandle only while it is
 * true — with `minPx` at or above `maxPx` a drag has nowhere to go, and a grip
 * that can be grabbed but not moved promises a drag that never happens.
 *
 * @param resizable - When false the hook is mounted but inert. Safe to call
 *   unconditionally; the `resizable` flag controls activation at runtime.
 * @param storageKey - localStorage key for cross-session width persistence.
 * @param asideRef  - Ref to the panel element, used to measure the right edge.
 */
export function useDragResizeWidth({
  resizable,
  storageKey,
  asideRef,
  mounted = true,
  edge = "left",
  minPx = RESIZE_MIN_PX,
  maxPx = RESIZE_MAX_PX,
  initialWidthPx,
}: {
  resizable: boolean;
  storageKey: string;
  asideRef: React.RefObject<HTMLElement | null>;
  /**
   * Which edge carries the handle. "left" is a right-docked panel (the preview
   * pane): its right edge is pinned and the pointer moves the left one.
   * "right" is a left-docked element (a comparison column) whose left edge is
   * pinned instead.
   */
  edge?: "left" | "right";
  /** Interactive bounds in px. A 480px floor is right for a preview pane and
   *  wrong for a column in a deck of eight, so the caller names them. */
  minPx?: number;
  maxPx?: number;
  /** Server-read preference for the first paint; localStorage can refresh it
   * after mount. Reset still returns to the caller's ordinary default. */
  initialWidthPx?: number;
  /**
   * Pass false when the panel element is not in the DOM yet (e.g. when the
   * parent conditionally returns null before a trigger fires). The effect
   * re-runs when this transitions to true so the ResizeObserver attaches to
   * the newly-mounted element. Defaults to true (element always in DOM).
   */
  mounted?: boolean;
}) {
  const [userWidthPx, setUserWidthPx] = useState<number | null>(() =>
    initialWidthPx !== undefined && Number.isFinite(initialWidthPx) && initialWidthPx >= minPx && initialWidthPx <= maxPx ? initialWidthPx : null,
  );
  const draggingRef = useRef(false);

  // Safety net: clear data-panel-dragging if the panel unmounts mid-drag so the
  // flag cannot leak and pin later panels to the no-transition state forever.
  useEffect(() => {
    return () => {
      if (typeof document !== "undefined") {
        document.documentElement.removeAttribute("data-panel-dragging");
      }
    };
  }, []);

  // Hydrate from localStorage on mount.
  useEffect(() => {
    if (!resizable || !storageKey || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const n = Number(raw);
        if (Number.isFinite(n) && n >= minPx && n <= maxPx) {
          setUserWidthPx(n);
        }
      }
    } catch {
      // Ignore (private mode, etc.)
    }
  }, [resizable, storageKey, minPx, maxPx]);

  const persistWidth = useCallback(
    (px: number) => {
      if (!storageKey || typeof window === "undefined") return;
      try {
        window.localStorage.setItem(storageKey, String(px));
      } catch {
        // Ignore
      }
    },
    [storageKey],
  );

  const onResizeHandlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!resizable) return;
      e.preventDefault();
      const handle = e.currentTarget;
      handle.setPointerCapture(e.pointerId);
      draggingRef.current = true;
      if (typeof document !== "undefined") {
        document.documentElement.setAttribute("data-panel-dragging", "1");
      }
      // The pinned edge stays put while dragging; the other tracks the pointer.
      const rect = asideRef.current?.getBoundingClientRect();
      const pinned = edge === "left" ? (rect?.right ?? window.innerWidth) : (rect?.left ?? 0);
      // Capture the natural width at drag start for the direction-reversal guard.
      // Capture the natural width at drag start so computeDragWidth can apply
      // the direction-reversal guard: when the panel starts outside the
      // interactive range and the pointer is still on the same side, clamping
      // would reverse the gesture direction — computeDragWidth returns null for
      // those cases.
      const startNaturalWidth = rect?.width ?? minPx;
      const onMove = (ev: PointerEvent) => {
        if (!draggingRef.current) return;
        const rawWidth = edge === "left" ? pinned - ev.clientX : ev.clientX - pinned;
        const newWidth = computeDragWidth(rawWidth, startNaturalWidth, minPx, maxPx);
        if (newWidth === null) return; // direction-reversal guard fired
        setUserWidthPx(newWidth);
      };
      const onUp = () => {
        draggingRef.current = false;
        if (typeof document !== "undefined") {
          document.documentElement.removeAttribute("data-panel-dragging");
        }
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", onUp);
        handle.removeEventListener("pointercancel", onUp);
        setUserWidthPx((cur) => {
          if (cur != null) persistWidth(cur);
          return cur;
        });
      };
      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp);
      handle.addEventListener("pointercancel", onUp);
    },
    [resizable, persistWidth, asideRef, edge, minPx, maxPx],
  );

  const resetUserWidth = useCallback(() => {
    setUserWidthPx(null);
    if (storageKey && typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        // Ignore
      }
    }
  }, [storageKey]);

  /**
   * Keyboard resize for the drag handle. ArrowLeft grows the panel (moves the
   * left edge left), ArrowRight shrinks it, Home resets to the default width.
   * Pass this to the PanelResizeHandle so keyboard users get step-wise control.
   */
  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Home") {
        event.preventDefault();
        resetUserWidth();
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      setUserWidthPx((current) => {
        // Use the live rendered width as the step base so keyboard users always
        // operate on the visible state. computeKeyboardStep applies the direction-
        // reversal guard and returns null for no-op cases (panel outside range,
        // key would move it further out of range).
        const rendered = asideRef.current?.getBoundingClientRect().width ?? minPx;
        // The grow key follows the pinned edge: on a right-docked panel
        // ArrowLeft grows it; on a left-docked column ArrowRight does.
        const growKey = edge === "left" ? "ArrowLeft" : "ArrowRight";
        const asStep = event.key === growKey ? "ArrowLeft" : "ArrowRight";
        const next = computeKeyboardStep(null, rendered, asStep, minPx, maxPx);
        if (next === null) return current; // direction-reversal guard fired
        persistWidth(next);
        return next;
      });
    },
    [resetUserWidth, persistWidth, asideRef, edge, minPx, maxPx],
  );

  // Track rendered width via ResizeObserver so aria-valuenow always has a
  // concrete value, even when userWidthPx is null (CSS controls the width).
  // The effect includes `mounted` in its deps so it re-runs when the panel
  // element appears for the first time (e.g. PreviewPane mounting its aside).
  //
  // Starts as null — the separator is not keyboard-focusable until the
  // ResizeObserver fires and delivers the actual rendered width. This avoids
  // announcing a hard-coded placeholder value (e.g. 480) to assistive tech
  // when the panel might render at a very different CSS-natural width.
  const [renderedWidthPx, setRenderedWidthPx] = useState<number | null>(null);
  useEffect(() => {
    if (!mounted || typeof window === "undefined" || !("ResizeObserver" in window)) return;
    const el = asideRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w =
        entries[0]?.borderBoxSize?.[0]?.inlineSize ?? entries[0]?.contentRect.width;
      if (w != null) setRenderedWidthPx(Math.round(w));
    });
    ro.observe(el);
    setRenderedWidthPx(Math.round(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, [mounted]); // re-runs when panel appears; asideRef is stable (useRef)

  // effectiveWidthPx: user-chosen width when set; falls back to CSS-rendered width.
  // renderedWidthPx: always reflects what the browser actually renders (no clamping).
  // Use renderedWidthPx for aria-valuenow so assistive tech reports the visible state,
  // not a potentially stale or viewport-capped user preference.
  const effectiveWidthPx: number | undefined =
    userWidthPx != null ? userWidthPx : (renderedWidthPx ?? undefined);
  const canResize = resizable && hasVisibleTravel(minPx, maxPx);

  return { userWidthPx, effectiveWidthPx, renderedWidthPx, canResize, onResizeHandlePointerDown, resetUserWidth, onKeyDown };
}

/**
 * Drag handle for panel-edge resize. Renders as a narrow invisible strip with
 * a visible grip dot on hover. Always uses `position: absolute` so the host
 * panel must have `position: relative`.
 */
export function PanelResizeHandle({
  onPointerDown,
  onDoubleClick,
  onKeyDown,
  edge = "left",
  label = "Resize panel",
  valuenow,
}: {
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onDoubleClick: () => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  edge?: "left" | "right";
  label?: string;
  /** Current panel width in px — sets aria-valuenow for WAI-ARIA separator semantics. */
  valuenow?: number;
}) {
  return (
    <div
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      // Only keyboard-focusable once the ResizeObserver has measured the
      // actual rendered width; until then valuenow is null and there is no
      // meaningful position to announce to assistive tech.
      tabIndex={valuenow != null ? 0 : -1}
      className={cn(
        // Hidden on mobile (touch targets are finger-sized, not 10px), visible
        // on md+ as a flex strip. Cursor and hover cues make the affordance
        // discoverable without permanently occupying layout space.
        "group absolute top-0 z-40 hidden h-full w-2.5 cursor-col-resize items-center justify-center bg-transparent transition-colors hover:bg-foreground/5 focus-visible:bg-foreground/5 focus-visible:outline-none md:flex",
        edge === "left" ? "left-0" : "right-0 translate-x-1/2",
      )}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      // WAI-ARIA 1.2 requires aria-valuenow to lie within [aria-valuemin,
      // aria-valuemax]. The interactive range is 480–1600 px, but the panel
      // can render outside that range (e.g. narrow-viewport natural CSS widths
      // below 480 px, or half-panes above 1600 px on wide screens). Expand the
      // advertised bounds to encompass the actual rendered value so the three
      // attributes are always consistent: valuemin = min(480, valuenow),
      // valuemax = max(1600, valuenow). Assistive tech announces the position
      // the user actually sees, and the constraint violation disappears.
      aria-valuenow={valuenow != null ? Math.round(valuenow) : undefined}
      aria-valuemin={valuenow != null ? Math.min(RESIZE_MIN_PX, Math.round(valuenow)) : undefined}
      aria-valuemax={valuenow != null ? Math.max(RESIZE_MAX_PX, Math.round(valuenow)) : undefined}
      title="Drag to resize · double-click to reset"
    >
      {/* Visible grip — faint at rest, stronger on hover. */}
      <span className="h-10 w-1 rounded-full bg-border transition-colors group-hover:bg-muted-foreground/50" />
    </div>
  );
}

// NOTE: intentionally NO backdrop-filter on this shell. A backdrop-filter makes
// this element the containing block for `position:fixed` descendants and starts a
// new stacking context — which breaks nested overlays (dropdowns clipped, click
// targets shifted). Production regression confirmed tycoon.us 2026-07-18. The
// glass language lives on nav and cards, not on this frame.
const SURFACE_ASIDE_CLASS =
  "relative flex h-full w-full flex-col overflow-hidden bg-[var(--app-workspace-bg)] pt-[env(safe-area-inset-top,0px)] shadow-2xl md:h-[calc(100dvh-1.5rem)] md:rounded-card md:border md:border-line md:pt-0";

/**
 * Inline (non-floating) right-side panel frame. Use when the panel sits in the
 * normal document flow alongside other content rather than overlaying it.
 * Adds drag-to-resize on the left edge with localStorage persistence.
 */
export function RightSideSurfaceFrame({
  children,
  ariaLabel,
  size = "default",
  resizable = true,
  resizeStorageKey,
  className,
}: {
  children: ReactNode;
  ariaLabel: string;
  size?: SurfaceSize;
  /** When true (default), renders a draggable left-edge resize handle. */
  resizable?: boolean;
  /** localStorage key for persisting user-resized width. Derived from ariaLabel when omitted. */
  resizeStorageKey?: string;
  className?: string;
}) {
  const asideRef = useRef<HTMLElement | null>(null);
  const storageKey = resizeStorageKey ?? deriveResizeStorageKey(ariaLabel);
  const { userWidthPx, effectiveWidthPx, renderedWidthPx, onResizeHandlePointerDown, resetUserWidth, onKeyDown } =
    useDragResizeWidth({
      resizable,
      storageKey,
      asideRef,
    });

  const forceFullWidth = size === "full";
  const sizeClass = forceFullWidth || userWidthPx == null ? widthClass(size) : "";
  const inlineWidthStyle =
    !forceFullWidth && userWidthPx != null
      ? { width: `${userWidthPx}px`, maxWidth: "100%" }
      : undefined;

  return (
    <aside
      ref={asideRef}
      className={cn(SURFACE_ASIDE_CLASS, sizeClass, className)}
      role="dialog"
      aria-modal="false"
      aria-label={ariaLabel}
      style={inlineWidthStyle}
    >
      {resizable && !forceFullWidth && (
        <PanelResizeHandle
          onPointerDown={onResizeHandlePointerDown}
          onDoubleClick={resetUserWidth}
          onKeyDown={onKeyDown}
          valuenow={renderedWidthPx ?? undefined}
        />
      )}
      {children}
    </aside>
  );
}

/**
 * Floating (fixed-positioned) right-side panel frame. Renders as a `fixed
 * inset-0` overlay, right-aligned. Includes mobile fullscreen + body.overflow
 * lock + focus trap, floatingPanelStack (Escape belongs to topmost panel only),
 * optional scrim + dismiss, optional entry animation, and `pushContentVar` for
 * CSS-var-driven content shifting (split layout, not cover).
 */
export function RightSideFloatingSurfaceFrame({
  children,
  ariaLabel,
  size = "comfortable",
  resizable = true,
  resizeStorageKey,
  pushContentVar,
  animateIn = false,
  modal = false,
  modalOnMobile = false,
  onDismiss,
  className,
  outerClassName,
  onEscape,
  open = true,
  presentation = "floating",
  inlineMaxWidthPx,
  overlayLeftPx,
  takeoverCoveredRef,
  fullscreenCoveredRef,
  widthTransition = true,
  side = "right",
}: {
  children: ReactNode;
  /**
   * The edge the panel is attached to. `left` is the phone's navigation drawer: the panel sits
   * against the left edge at its caller's width instead of after the sidebar, slides in from the
   * left, and offers no drag handle. Everything else — scrim, Escape, focus trap, scroll lock —
   * is the same surface.
   */
  side?: "left" | "right";
  ariaLabel: string;
  /**
   * Whether a change of the panel's width eases over the base duration.
   * On by default for a card whose width is its own; a panel whose width is
   * decided by the room beside it (the inline dock under its measured cap)
   * passes false, so a cap applied as it opens lands in the same frame
   * instead of easing in while the columns around it are still settling.
   */
  widthTransition?: boolean;
  /**
   * Whether the panel is showing. A closed panel keeps its children mounted —
   * an iframe, a scroll position, an unsent draft — but claims none of the
   * things an open one does: no scrim, no Escape, no focus trap, and no
   * `data-right-panel-open`, so the global action button is not hidden behind
   * a panel nobody can see. Callers that unmount instead can leave it alone.
   */
  open?: boolean;
  /**
   * How this surface is showing. One mounted host serves all of them: the
   * wrapper and the panel's own classes change, nothing moves in the tree.
   * A consumer whose children hold state — an iframe, a scroll position, an
   * unsent draft — must not be made of two components that take turns, because
   * swapping one for the other is a remount and the state goes with it.
   *
   * `floating` is the overlay card, and the only presentation that claims
   * anything outside itself: the scrim, Escape, the focus trap, the phone's
   * scroll lock and `data-right-panel-open`. `inline` is a column in the
   * normal flow, which claims none of that; a full-screen panel is `inline`
   * plus the caller's own positioning.
   */
  presentation?: "floating" | "inline";
  /**
   * Inline only: cap the panel at this many px. The caller measures the room
   * left beside the conversation; without the cap a persisted drag width wider
   * than that room would squeeze the conversation below its minimum. A cap at
   * or under the drag's floor leaves the edge nowhere to go, so the frame
   * offers no drag handle until the room comes back.
   */
  inlineMaxWidthPx?: number | null;
  /**
   * Floating only: anchor the overlay's left edge at this viewport x instead of
   * the sidebar-width var, and present the panel flush — full height, square
   * corners, left border only, no shadow, no padding around it, filling the
   * rest of the window. That reads as the docked panel taking over the
   * conversation's column rather than a card floating above the page. The drag
   * handle stays off: the anchor is measured, not negotiable.
   */
  overlayLeftPx?: number | null;
  /**
   * The element the takeover covers. A takeover is not a modal — it hides one
   * column and leaves the rail beside it visible and usable — so it cannot
   * answer the problem by trapping focus. Instead, while the takeover is up
   * this subtree alone is marked `inert`: the controls completely hidden
   * behind the panel stop taking Tab, clicks and assistive-tech focus, and
   * everything still on screen keeps working. Omit it and the takeover only
   * changes geometry, which leaves those controls reachable.
   */
  takeoverCoveredRef?: RefObject<HTMLElement | null>;
  /**
   * Layout containing content that a full-width surface may cover. The frame
   * withdraws covered subtrees within this layout. A compound region marked
   * `data-surface-cover-region` is withdrawn when any part is covered,
   * leaving visible navigation and its own retained content usable. Coverage
   * follows layout changes without changing the surface's position or width.
   */
  fullscreenCoveredRef?: RefObject<HTMLElement | null>;
  size?: SurfaceSize;
  /**
   * When true the panel is a real modal: a scrim covers everything behind it,
   * clicking the scrim dismisses, and assistive tech sees aria-modal="true".
   */
  modal?: boolean;
  /** Keep the desktop drawer non-modal while giving its phone form a dismissible scrim. */
  modalOnMobile?: boolean;
  /** Required for `modal` to be dismissible by clicking the scrim. */
  onDismiss?: () => void;
  /**
   * When set, continuously writes this panel's rendered width (px) to the named
   * CSS custom property on `<html>` so the page content can reserve space and
   * shrink instead of being covered (split layout, not overlay). Cleared on unmount.
   */
  pushContentVar?: string;
  resizable?: boolean;
  resizeStorageKey?: string;
  /** When true, the panel slides in from the right edge on mount. */
  animateIn?: boolean;
  className?: string;
  /** Extra class for the outer fixed full-viewport container, not the inner aside. */
  outerClassName?: string;
  /** Close handler for the Escape key. Omit for panels that must stay open. */
  onEscape?: () => void;
}) {
  const [entered, setEntered] = useState(!animateIn);
  useEffect(() => {
    if (!animateIn) return;
    const id = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(id);
  }, [animateIn]);

  const asideRef = useRef<HTMLElement | null>(null);
  // Only an open floating panel claims anything beyond its own box. A closed
  // one, or one presenting inline, keeps its children and takes nothing: no
  // scrim, no Escape, no focus trap, no phone scroll lock, no
  // `data-right-panel-open` — so the global action button is not hidden behind
  // a panel nobody can see, and an inline column does not swallow Escape.
  const claiming = open && presentation === "floating";
  const mobileFullscreen = useMobileFullscreenSurface(asideRef, claiming);
  const effectiveModal = claiming && (modal || (modalOnMobile && mobileFullscreen));
  const left = side === "left";
  const effectiveResizeStorageKey = resizeStorageKey ?? deriveResizeStorageKey(ariaLabel);
  const forceFullWidth = size === "full";
  const clampInline = presentation === "inline" && !forceFullWidth && inlineMaxWidthPx != null;
  const { userWidthPx, effectiveWidthPx, renderedWidthPx, canResize, onResizeHandlePointerDown, resetUserWidth, onKeyDown } =
    useDragResizeWidth({
      resizable: resizable && !left && (!clampInline || hasVisibleTravel(RESIZE_MIN_PX, inlineMaxWidthPx ?? 0)),
      storageKey: effectiveResizeStorageKey,
      asideRef,
    });

  // Push the page content left by exactly this panel's rendered width.
  useEffect(() => {
    if (!open || !pushContentVar || typeof window === "undefined") return;
    const root = document.documentElement;
    const el = asideRef.current;
    if (!el) return;
    const write = () =>
      root.style.setProperty(pushContentVar, `${Math.round(el.getBoundingClientRect().width)}px`);
    write();
    const ro = new ResizeObserver(write);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty(pushContentVar);
    };
  }, [open, pushContentVar, userWidthPx]);

  // Track open floating panels on <html> so the global FAB can hide.
  const panelToken = useRef<symbol>(Symbol("floating-panel"));
  useEffect(() => {
    if (!claiming || typeof document === "undefined") return;
    const token = panelToken.current;
    openFloatingPanels += 1;
    floatingPanelStack.push(token);
    document.documentElement.setAttribute("data-right-panel-open", "1");
    return () => {
      openFloatingPanels = Math.max(0, openFloatingPanels - 1);
      const at = floatingPanelStack.lastIndexOf(token);
      if (at >= 0) floatingPanelStack.splice(at, 1);
      if (openFloatingPanels === 0)
        document.documentElement.removeAttribute("data-right-panel-open");
    };
  }, [claiming]);

  // Escape — only the topmost panel in the stack handles it.
  useEffect(() => {
    if (!claiming || !onEscape || typeof document === "undefined") return;
    const token = panelToken.current;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.isComposing) return;
      if (floatingPanelStack[floatingPanelStack.length - 1] !== token) return;
      if (transientOverlayOpen(asideRef.current ?? undefined)) return;
      event.preventDefault();
      onEscape();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onEscape, claiming]);

  // Desktop focus trap for modal — useMobileFullscreenSurface handles phones;
  // this covers the desktop path where effectiveModal=true but mobileFullscreen=false.
  useEffect(() => {
    if (!effectiveModal || mobileFullscreen || typeof document === "undefined") return;
    const surface = asideRef.current;
    if (!surface) return;
    const returnFocusTo =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    surface.focus({ preventScroll: true });
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      // Only the topmost modal in the stack handles Tab so lower modals do not
      // intercept traversal within the top modal and cause focus churn.
      if (floatingPanelStack.at(-1) !== token) return;
      if (transientOverlayOpen(surface)) return;
      const focusable = [
        ...surface.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ].filter((el) => {
        if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
        const style = window.getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden";
      });
      if (focusable.length === 0) {
        event.preventDefault();
        surface.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0]!;
      const last = focusable.at(-1)!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (!surface.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    };
    // focusin fallback for cross-document containment (see mobile trap above for rationale).
    // Also restricted to the topmost floating panel so stacked modals do not
    // steal focus from one another when both have document-level focusin handlers.
    const token = panelToken.current;
    const trapFocusIn = (event: FocusEvent) => {
      if (floatingPanelStack.at(-1) !== token) return;
      if (transientOverlayOpen(surface)) return;
      const target = event.target;
      if (target instanceof Node && surface.contains(target)) return;
      const focusable = [
        ...surface.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ].filter((el) => {
        if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
        const style = window.getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden";
      });
      (focusable[0] ?? surface).focus({ preventScroll: true });
    };

    document.addEventListener("keydown", trap);
    document.addEventListener("focusin", trapFocusIn);
    return () => {
      document.removeEventListener("keydown", trap);
      document.removeEventListener("focusin", trapFocusIn);
      if (returnFocusTo?.isConnected) returnFocusTo.focus({ preventScroll: true });
    };
  }, [effectiveModal, mobileFullscreen]);

  // The takeover form is the floating presentation shaped like the docked one:
  // anchored at the conversation's left edge, flush with it, filling the rest
  // of the window — instead of a padded card floating above the page.
  const takeover = presentation === "floating" && !forceFullWidth && overlayLeftPx != null;

  // A closed dock keeps the presentation it had but renders hidden, so it
  // covers nothing — and a column left inert behind it would strand the
  // conversation with no panel on top of it.
  const coveredColumnActive = open && (takeover || forceFullWidth);

  const coveredElements = useRef(new Map<HTMLElement, boolean>());
  const coveredFocus = useRef<HTMLElement | null>(null);
  const releaseCoveredContent = useCallback(() => {
    for (const [element, ownsInert] of coveredElements.current) {
      if (ownsInert) element.removeAttribute("inert");
    }
    coveredElements.current.clear();
    const target = coveredFocus.current;
    coveredFocus.current = null;
    if (target?.isConnected && !target.closest("[inert]")) target.focus({ preventScroll: true });
  }, []);

  useEffect(() => releaseCoveredContent, [releaseCoveredContent]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (!coveredColumnActive) {
      releaseCoveredContent();
      return;
    }
    const surface = asideRef.current;
    if (!surface) return;
    const scope = forceFullWidth ? fullscreenCoveredRef?.current : null;
    let frame = 0;
    let disposed = false;
    const observed = new Set<Element>();
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(reconcile);
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    const reconcile = () => {
      frame = 0;
      if (disposed) return;
      const desired = new Set<HTMLElement>();
      const column = takeoverCoveredRef?.current;
      if (column) desired.add(column);
      const bounds = surface.getBoundingClientRect();
      const visited = new Set<Element>([surface]);
      const visit = (element: HTMLElement) => {
        if (element === surface || surface.contains(element)) return;
        visited.add(element);
        if (desired.has(element)) return;
        const rect = element.getBoundingClientRect();
        const overlaps = rect.width > 0 && rect.height > 0
          && rect.right > bounds.left && rect.left < bounds.right
          && rect.bottom > bounds.top && rect.top < bounds.bottom;
        const covered = overlaps && rect.left >= bounds.left && rect.right <= bounds.right
          && rect.top >= bounds.top && rect.bottom <= bounds.bottom;
        if (!element.contains(surface) && (covered || (overlaps && element.hasAttribute("data-surface-cover-region")))) {
          desired.add(element);
          return;
        }
        for (const child of element.children) {
          if (child instanceof HTMLElement) visit(child);
        }
      };
      if (scope) visit(scope);
      const active = document.activeElement;
      const swallowed = active instanceof HTMLElement && [...desired].some(element => element.contains(active));
      if (swallowed) coveredFocus.current = active;
      for (const [element, ownsInert] of coveredElements.current) {
        if (desired.has(element)) continue;
        if (ownsInert) element.removeAttribute("inert");
        coveredElements.current.delete(element);
      }
      for (const element of desired) {
        if (coveredElements.current.has(element)) continue;
        const ownsInert = !element.hasAttribute("inert");
        coveredElements.current.set(element, ownsInert);
        if (ownsInert) element.setAttribute("inert", "");
      }
      if (swallowed) surface.focus({ preventScroll: true });
      const target = coveredFocus.current;
      if (target && ![...desired].some(element => element.contains(target))) {
        coveredFocus.current = null;
        if (target.isConnected && !target.closest("[inert]")) target.focus({ preventScroll: true });
      }
      for (const element of observed) {
        if (visited.has(element)) continue;
        observer?.unobserve(element);
        observed.delete(element);
      }
      for (const element of visited) {
        if (observed.has(element)) continue;
        observed.add(element);
        observer?.observe(element);
      }
    };
    reconcile();
    const mutations = scope ? new MutationObserver(schedule) : null;
    if (scope) mutations?.observe(scope, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-surface-cover-region"],
    });
    scope?.addEventListener("scroll", schedule, true);
    return () => {
      disposed = true;
      observer?.disconnect();
      mutations?.disconnect();
      scope?.removeEventListener("scroll", schedule, true);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [coveredColumnActive, forceFullWidth, takeoverCoveredRef, fullscreenCoveredRef, releaseCoveredContent]);

  // A user-dragged width is a desktop concept: apply only at md+ via a CSS var
  // so mobile always gets w-full from the base class.
  const sizeClass = takeover
    ? ""
    : !forceFullWidth && userWidthPx != null
      ? "md:w-[var(--surface-user-w)]"
      : widthClass(size);
  const inlineWidthStyle =
    !takeover && !forceFullWidth && userWidthPx != null
      ? ({
          "--surface-user-w": `min(${userWidthPx}px, calc(100vw - var(--sidebar-width) - 32px))`,
        } as CSSProperties)
      : undefined;
  const asideStyle = (() => {
    const style: CSSProperties = { ...inlineWidthStyle };
    if (clampInline) style.maxWidth = `${Math.max(0, inlineMaxWidthPx ?? 0)}px`;
    return Object.keys(style).length > 0 ? style : undefined;
  })();

  const widthTransitions = widthTransition && !takeover && (forceFullWidth || userWidthPx == null);
  const transitionClass = animateIn
    ? widthTransitions
      ? "transition-[width,transform] duration-base ease-out"
      : "transition-transform duration-base ease-out"
    : widthTransitions
      ? "transition-[width] duration-base ease-out"
      : "";

  const floating = presentation === "floating";
  return (
    // One host for every presentation. `display: contents` keeps the inline and
    // full-screen forms out of the layout entirely, so the panel below is the
    // row's own child exactly as it was — and, because it is always this same
    // element, going from inline to floating to closed and back never moves the
    // panel in the tree. Exactly one display class is written, so which of
    // `hidden` and `contents` wins is never a question of stylesheet order.
    <div
      className={cn(
        !open
          ? "hidden"
          : floating
            ? cn(
                "fixed inset-0 z-modal flex",
                left ? "justify-start" : "justify-end",
                // Start after the left rail so the overlay never covers it.
                left
                  ? null
                  : takeover
                    ? "md:left-[var(--dock-overlay-left)]"
                    : "md:left-[var(--sidebar-width)]",
                effectiveModal ? "pointer-events-auto" : "pointer-events-none",
                !forceFullWidth && !takeover && !left && "md:p-3",
              )
            : "contents",
        outerClassName,
      )}
      style={
        takeover
          ? ({ "--dock-overlay-left": `${Math.max(0, Math.round(overlayLeftPx ?? 0))}px` } as CSSProperties)
          : undefined
      }
    >
      {/* Scrim — turns the panel from "drawn on top" into "a layer over the page".
          Must be fixed (not absolute) so it covers the full viewport including the
          rail, which sits outside this container. */}
      {effectiveModal && (
        <div
          aria-hidden
          onClick={onDismiss}
          className={cn(
            "fixed inset-0 bg-black/40 transition-opacity duration-base ease-out",
            animateIn && !entered ? "opacity-0" : "opacity-100",
          )}
        />
      )}
      <aside
        ref={asideRef}
        className={cn(
          SURFACE_ASIDE_CLASS,
          floating && "pointer-events-auto",
          effectiveModal && "relative",
          sizeClass,
          forceFullWidth && "md:h-full md:rounded-none md:border-0 shadow-none",
          takeover && "md:h-full md:rounded-none md:border-0 md:border-l md:border-line shadow-none",
          transitionClass,
          animateIn && !entered && (left ? "-translate-x-full" : "translate-x-full"),
          animateIn && entered && "translate-x-0",
          className,
        )}
        role="dialog"
        aria-modal={effectiveModal || (claiming && mobileFullscreen) ? "true" : "false"}
        aria-label={ariaLabel}
        data-workspace-surface={
          !floating
            ? "inline"
            : effectiveModal
              ? "modal"
              : mobileFullscreen
                ? "mobile-modal"
                : takeover
                  ? "desktop-takeover"
                  : "desktop-nonmodal"
        }
        tabIndex={-1}
        style={asideStyle}
      >
        {canResize && !forceFullWidth && !takeover && (
          <PanelResizeHandle
            onPointerDown={onResizeHandlePointerDown}
            onDoubleClick={resetUserWidth}
            onKeyDown={onKeyDown}
            valuenow={renderedWidthPx ?? undefined}
          />
        )}
        {children}
      </aside>
    </div>
  );
}
