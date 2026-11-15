"use client";

// How content inside a transcript opens a document in the right panel without
// knowing which panel the app draws. Renderers (markdown media, file parts,
// library rows) read the opener from context and emit an open event; the
// app's preview pane provides the opener and owns everything after the emit.

import { createContext, useContext, useMemo, type ReactNode } from "react";

/** The one method a renderer needs from the app's preview channel. */
export type PreviewEmitter<E = never> = { emit: (event: E) => void };

type Opener = { channel: unknown; readOnly: boolean };

const OpenerContext = createContext<Opener | null>(null);
const ColumnIdContext = createContext<string | null>(null);

/**
 * Supplies the document opener to everything below it. The preview pane
 * renders this with its channel; outside one, renderers get null and keep
 * their non-preview behaviour.
 */
export function PreviewOpenerProvider<C>({ channel, readOnly = false, children }: { channel: C; readOnly?: boolean; children: ReactNode }) {
  const value = useMemo(() => ({ channel, readOnly }), [channel, readOnly]);
  return <OpenerContext.Provider value={value}>{children}</OpenerContext.Provider>;
}

/**
 * The enclosing preview channel, typed by the app that supplied it, or null
 * outside a preview pane. Callers that only emit can rely on the default.
 */
export function usePreviewHostChannel<C = PreviewEmitter<unknown>>(): C | null {
  return (useContext(OpenerContext)?.channel as C | undefined) ?? null;
}

/** True inside a read-only preview surface, such as a shared link. */
export function usePreviewReadOnly(): boolean {
  return useContext(OpenerContext)?.readOnly === true;
}

/** Tags nested open() calls with the enclosing column, without prop-drilling. */
export function ColumnIdProvider({ id, children }: { id: string; children: ReactNode }) {
  return <ColumnIdContext.Provider value={id}>{children}</ColumnIdContext.Provider>;
}

/** The enclosing column's id: null outside a playground column. */
export function useColumnId(): string | null {
  return useContext(ColumnIdContext);
}

const previewIntent = new Map<string, number>();
const claimedIntent = new Map<string, number>();

/** Invalidate whatever a column had in flight: the reader has chosen since. */
export function supersedePreviewIntent(columnId: string | null): void {
  previewIntent.set(columnId ?? "", (previewIntent.get(columnId ?? "") ?? 0) + 1);
}

/**
 * A claim on a column's pane, taken before a slow read starts.
 *
 * The returned check is false once anything else has opened or selected a
 * preview in that column, so the reader's latest choice is the one that lands.
 */
export function claimPreviewIntent(columnId: string | null): () => boolean {
  const claimed = (previewIntent.get(columnId ?? "") ?? 0) + 1;
  previewIntent.set(columnId ?? "", claimed);
  claimedIntent.set(columnId ?? "", claimed);
  return () => previewIntent.get(columnId ?? "") === claimed;
}

/**
 * Claim a column's pane for a read about to start, and hand back the one way
 * to land it: the returned emit is refused, and answers false, once anything
 * else has opened, dismissed or selected a preview in that column.
 *
 * Every asynchronous opener takes this rather than a bare channel. Holding
 * only a channel leaves nothing to check against, and an emitter with nothing
 * to check is how a slow read lands on top of the file its reader asked for
 * afterwards.
 */
export function claimPreviewOpen<E>(
  channel: PreviewEmitter<E> | null,
  columnId: string | null,
  abandoned?: AbortSignal,
): (event: E) => boolean {
  const key = columnId ?? "";
  const owns = claimPreviewIntent(columnId);
  const mine = previewIntent.get(key)!;
  const releaseIfStillMine = () => { if (claimedIntent.get(key) === mine) claimedIntent.delete(key); };
  abandoned?.addEventListener("abort", releaseIfStillMine, { once: true });
  return (event) => {
    releaseIfStillMine();
    if (!owns()) return false;
    supersedePreviewIntent(columnId);
    channel?.emit(event);
    return true;
  };
}

/**
 * Watch a column's preview intent without taking it.
 *
 * Background work — a discovery poll — must not claim: claiming supersedes
 * whatever a reader has started, which is the opposite of what work nobody
 * asked for should do. The returned check is false while a reader owns the
 * column, in either order: once anything has claimed, opened, dismissed or
 * selected a preview since the watch began, and while the newest thing to
 * happen is a reader's claim that has not landed yet.
 *
 * A claim settles either way: landing opens the preview, and a read abandoned
 * before it lands gives the column back through its own abort signal. Only the
 * claim's own generation is released, so a reader who claimed after it is not
 * given away by an older read letting go.
 */
export function observePreviewIntent(columnId: string | null): () => boolean {
  const key = columnId ?? "";
  const seen = previewIntent.get(key) ?? 0;
  return () => (previewIntent.get(key) ?? 0) === seen && claimedIntent.get(key) !== seen;
}
