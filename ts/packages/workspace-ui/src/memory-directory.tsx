"use client";

import type { ComponentType, ReactNode } from "react";

export type DirectoryMemory =
  | { kind: "personal"; index: number; text: string }
  | { kind: "workspace"; id: string; path: string; preview: string; updatedAt: string; bytes: number; workspaceName: string; workspaceSlug: string; storeId: string; storeName: string; attach: "none" | "read_only" | "read_write"; archived: boolean };
export type MemoryDirectoryError = { key: string; kind: "personal" | "workspace" | "discovery" | "note"; message: string; workspaceName?: string; onRetry?: () => void; disabled?: boolean };
export type MemoryDirectoryRowProps<Menu = ReactNode> = {
  row: DirectoryMemory; title: ReactNode; description: ReactNode; byline: ReactNode; timestamp: ReactNode; badge: ReactNode;
  selected: boolean; openLabel?: string; menuLabel: string; onOpen: (event: { metaKey?: boolean }) => void; menu: Menu;
};
export type MemoryDirectoryProps<Menu = ReactNode> = {
  rows: readonly DirectoryMemory[]; totalCount: number; query: string;
  personalLoading: boolean; discoveryLoading?: boolean; workspaceLoading: boolean; personalBusy: boolean;
  errors: readonly MemoryDirectoryError[]; hasPersonalEntries: boolean; status: string;
  selectedId?: string | null; personalLabel: string;
  onOpen: (row: Extract<DirectoryMemory, { kind: "workspace" }>, event: { metaKey?: boolean }) => void;
  renderMenu: (row: DirectoryMemory, label: string) => Menu;
  formatSize?: (bytes: number) => string; formatDate?: (date: string) => string;
  policy: { hideEmptyOnFailure: boolean; status: "always" | "when-present"; attach: "compact" | "full"; toggleOpenLabel?: boolean };
  Row: ComponentType<MemoryDirectoryRowProps<Menu>>;
  List: ComponentType<{ children: ReactNode }>;
  State: ComponentType<{ kind: "loading" | "empty"; title: string; children?: ReactNode }>;
  Error: ComponentType<{ error: MemoryDirectoryError; children: ReactNode }>;
  Retry: ComponentType<{ error: MemoryDirectoryError; children: ReactNode }>;
  classes?: { personalTitle?: string; noteTitle?: string; description?: string; byline?: string; badge?: string; footnote?: string; status?: string; content?: string; listContainer?: string };
  wrapContent?: boolean;
};
const ATTACH = { none: null, read_only: "Always loaded · read-only", read_write: "Always loaded · agents can update" };
const FOOTNOTE = "Shared by everyone in this workspace and used in its chats across agents. Changes apply to future messages; deleting a memory does not remove it from existing chat history.";

/** The complete read-only memory directory. Hosts own data, mutations, menus and editors. */
export function MemoryDirectoryView<Menu = ReactNode>({ rows, totalCount, query, personalLoading, discoveryLoading = false, workspaceLoading, personalBusy, errors, hasPersonalEntries, status, selectedId, personalLabel, onOpen, renderMenu, formatSize, formatDate, policy, Row, List, State, Error: ErrorView, Retry, classes = {}, wrapContent = false }: MemoryDirectoryProps<Menu>) {
  const empty = <State kind="empty" title={query ? "No matching memories" : "No memories yet"}>{query ? "Try a different search term." : "Add a memory with the button above, or ask an agent to remember something."}</State>;
  const repeatedPaths = new Set(rows.flatMap((row, index) => row.kind === "workspace" && rows.findIndex((other) => other.kind === "workspace" && other.path === row.path) !== index ? [row.path] : []));
  const shownPath = (row: Extract<DirectoryMemory, { kind: "workspace" }>) => repeatedPaths.has(row.path) ? `${row.storeName}/${row.path.replace(/^\//, "")}` : row.path;
  const directory = (personalLoading || discoveryLoading || workspaceLoading) && totalCount === 0
    ? <State kind="loading" title="Loading memories" />
    : rows.length === 0 ? policy.hideEmptyOnFailure && totalCount === 0 && errors.length ? null : empty
        : <List>{rows.map((row) => {
          const personal = row.kind === "personal";
          const selected = !personal && selectedId === row.id;
          const label = personal ? `More actions for memory ${row.index + 1}` : `More actions for ${row.path}`;
          const attachTitle = !personal ? ATTACH[row.attach] : null;
          const badge = attachTitle ? <span className={classes.badge} data-attach-badge title={attachTitle}>{policy.attach === "compact" ? "Always loaded" : attachTitle}</span> : null;
          return <Row key={personal ? `personal-${row.index}` : `ws-${row.id}`} row={row}
            title={<span className={personal ? classes.personalTitle : classes.noteTitle} title={personal ? row.text : shownPath(row)}>{personal ? row.text : shownPath(row)}</span>}
            description={!personal && row.preview ? <span className={classes.description}>{row.preview}</span> : null}
            byline={<span className={classes.byline}>{personal ? personalLabel : <>{formatSize && row.bytes !== undefined ? `${formatSize(row.bytes)} · ` : ""}{row.workspaceName}</>}</span>}
            timestamp={!personal && formatDate && row.updatedAt ? <span>{formatDate(row.updatedAt)}</span> : null}
            badge={badge} selected={selected} openLabel={personal ? undefined : `${selected && policy.toggleOpenLabel ? "Close" : "Open"} ${row.path}`}
            onOpen={(event) => { if (!personal) onOpen(row, event); }} menuLabel={label} menu={renderMenu(row, label)} />;
        })}</List>;
  const content = <>{directory}{hasPersonalEntries ? <p className={classes.footnote}>{FOOTNOTE}</p> : null}{policy.status === "always" || status ? <p role="status" className={classes.status}>{status}</p> : null}</>;
  return <>
    {errors.filter(error => error.kind !== "note").map(error => <ErrorView key={error.key} error={error}>{error.kind === "workspace" ? `Could not load ${error.workspaceName} memory.` : error.kind === "discovery" ? "Could not load workspace memory." : error.message}{error.onRetry ? <> <Retry error={error}>Try again</Retry></> : null}</ErrorView>)}
    {errors.filter(error => error.kind === "note").map(error => <ErrorView key={error.key} error={error}>{error.message}</ErrorView>)}
    {wrapContent ? <div className={classes.content}><div className={classes.listContainer}>{content}</div></div> : content}
  </>;
}
