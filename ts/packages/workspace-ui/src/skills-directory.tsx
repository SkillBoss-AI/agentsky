"use client";

import type { ComponentType, ReactNode } from "react";

export type DirectorySkill = {
  id: string; displayName: string; description: string; updatedAt: string | null; status?: string;
  /** Whose new conversations start with the skill; absent when the platform did not say. */
  audience?: "everyone" | "you" | "member" | "nobody";
  /** Whether the reader may add it for everyone now. */
  canAddForEveryone?: boolean;
};
export type SkillDirectoryRowProps<Menu = ReactNode> = {
  id: string; title: ReactNode; description: ReactNode; updated: ReactNode;
  busy: boolean; disabled: boolean; openLabel: string; menuLabel: string;
  onOpen: () => void; menu: Menu;
};
export type SkillsDirectoryProps<Menu = ReactNode> = {
  entries: readonly DirectorySkill[];
  totalCount: number;
  loading?: boolean;
  error?: string | null;
  busyId?: string | null;
  disabled: boolean;
  busyMetadata?: "removing" | "updated";
  onOpen: (id: string) => void;
  onRetry: () => void;
  relativeAge: (date: string) => string;
  renderMenu: (entry: DirectorySkill, labels: { menu: string; remove: string }, disabled: boolean) => Menu;
  Row: ComponentType<SkillDirectoryRowProps<Menu>>;
  List: ComponentType<{ children: ReactNode }>;
  State: ComponentType<{ kind: "loading" | "empty" | "no-match"; title: string; children?: ReactNode; action?: ReactNode }>;
  Error: ComponentType<{ children: ReactNode }>;
  Retry: ComponentType<{ children: ReactNode; onClick: () => void }>;
  footnoteClassName?: string;
  descriptionClassName?: string;
  copy: {
    loading: string; empty: string; emptyHelp: string; noMatch: string; noMatchHelp?: string;
    retry: string; missingDescription: string; removing: string; open: (name: string) => string;
    menu: (name: string) => string; remove: string; footnote: string;
  };
  emptyAction?: ReactNode;
  search?: ReactNode;
  contentClassName?: string;
};

/** The skills directory's states, fields and actions; hosts retain storage, menus and document ownership. */
export function SkillsDirectoryView<Menu = ReactNode>({ entries, totalCount, loading = false, error, busyId, disabled, busyMetadata = "removing", onOpen, onRetry, relativeAge, renderMenu, Row, List, State, Error: ErrorView, Retry, footnoteClassName, descriptionClassName, copy, emptyAction, search, contentClassName }: SkillsDirectoryProps<Menu>) {
  return <>
    {error ? <ErrorView>{error}</ErrorView> : null}
    {search}
    <div className={contentClassName}>
    {loading ? error ? <Retry onClick={onRetry}>{copy.retry}</Retry> : <State kind="loading" title={copy.loading} />
      : totalCount === 0 ? <State kind="empty" title={copy.empty} action={emptyAction}>{copy.emptyHelp}</State>
      : entries.length === 0 ? <State kind="no-match" title={copy.noMatch}>{copy.noMatchHelp}</State>
      : <List>{entries.map((entry) => {
        const busy = busyId === entry.id;
        const menuLabel = copy.menu(entry.displayName);
        return <Row key={entry.id} id={entry.id}
          title={<span>{entry.displayName}</span>}
          description={<span className={descriptionClassName} title={entry.description || undefined}>{entry.description || copy.missingDescription}</span>}
          updated={busy && busyMetadata === "removing" ? copy.removing : entry.updatedAt ? <span data-skill-updated>{relativeAge(entry.updatedAt)}</span> : null}
          busy={busy} disabled={disabled} openLabel={copy.open(entry.displayName)} menuLabel={menuLabel}
          onOpen={() => onOpen(entry.id)} menu={renderMenu(entry, { menu: menuLabel, remove: copy.remove }, disabled)} />;
      })}</List>}
    {!loading && totalCount > 0 && copy.footnote ? <p className={footnoteClassName}>{copy.footnote}</p> : null}
    </div>
  </>;
}
