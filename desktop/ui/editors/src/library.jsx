import React, { createElement, useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { MemoryDirectoryView } from "@agent/workspace-ui/memory-directory";
import { SkillsDirectoryView } from "@agent/workspace-ui/skills-directory";
import { WEB_ICONS } from "../../src/web-icons.mjs";

function Icon({ name, size = 18 }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {(WEB_ICONS[name] ?? []).map(([tag, attrs], index) => createElement(tag, { ...attrs, key: index }))}
  </svg>;
}
function Slot({ value, render, clear, contents = false }) {
  const host = useRef(null);
  useLayoutEffect(() => { render(value, host.current); });
  useLayoutEffect(() => { const node = host.current; return () => clear(node); }, [clear]);
  return <span ref={host} style={contents ? { display: "contents" } : undefined} />;
}
function Row({ id, title, description, updated, busy, openLabel, onOpen, menu }) {
  return <li className="resource-item agents-card market-card plugin-card" role="button" tabIndex={0} data-plugin-on="true" data-skill-row={id} aria-label={openLabel} aria-busy={busy}
    onClick={onOpen} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onOpen(); } }}>
    <span className="plugin-mark" aria-hidden="true"><Icon name="sparkle" /></span>
    <div className="market-card-body"><span className="market-name">{title}</span><p className="plugin-line">{description}</p>{updated ? <p className="plugin-meta">{updated}</p> : null}</div>
    <span className="plugin-corner-slot" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>{menu}</span>
  </li>;
}
function List({ children }) { return <ul className="market-grid plugin-grid" aria-label="Your skills">{children}</ul>; }
function State({ kind, title, children }) {
  if (kind === "loading") return <p className="quiet"><span className="ui-spinner" data-size="xs" role="status" aria-label="Loading" /> {title}</p>;
  if (kind === "no-match") return <p className="quiet">{title}</p>;
  return <div className="empty"><span className="empty-icon"><Icon name="sparkle" size={20} /></span><strong>{title}</strong><p>{children}</p></div>;
}
function ErrorView({ children }) { return <div className="ui-notice" data-tone="danger" role="alert"><div>{children}</div></div>; }
function Retry({ children, onClick }) { return <button type="button" className="ui-button library-more" data-variant="secondary" data-size="sm" onClick={onClick}>{children}</button>; }
function NativeDirectory({ menu, render, clear, ...props }) {
  return <SkillsDirectoryView {...props} busyMetadata="updated" Row={Row} List={List} State={State} Error={ErrorView} Retry={Retry} footnoteClassName="library-footnote"
    renderMenu={(entry, labels, disabled) => <Slot value={menu(entry, labels, disabled)} render={render} clear={clear} />} />;
}

/** Mounts the shared skills directory in the existing local Library host. */
export function mountSkillsDirectory(element, props) {
  const root = createRoot(element);
  root.render(createElement(NativeDirectory, props));
  return { update: (next) => root.render(createElement(NativeDirectory, next)), destroy: () => root.unmount() };
}

function MemoryRow({ row, title, description, byline, badge, selected, openLabel, onOpen, menu }) {
  const personal = row.kind === "personal";
  const content = personal ? <><span className="library-thumb"><Icon name="sparkle" size={16} /></span><span className="library-text">{title}{byline}</span></>
    : <><span className="library-thumb"><Icon name="file" size={16} /></span><span className="library-text"><strong className="library-mono">{title}{badge ? <> {badge}</> : null}</strong>{description}{byline}</span></>;
  return <li className={`resource-item library-row${personal ? " library-memory-row" : selected ? " is-open" : ""}`} {...(personal ? { "data-memory-row": row.index } : { "data-note-row": row.id, "data-note-path": row.path })}>
    {personal ? content : <button type="button" className="library-row-open" aria-label={openLabel} aria-pressed={selected} onClick={onOpen}>{content}</button>}
    {personal ? <span className="library-actions">{menu}</span> : menu}
  </li>;
}
function MemoryList({ children }) { return <ul className="library-card" aria-label="Memory" data-memory-list>{children}</ul>; }
function MemoryState({ kind, title, children }) {
  if (kind === "loading") return <p className="quiet"><span className="ui-spinner" data-size="xs" role="status" aria-label="Loading" /> {title}…</p>;
  return <State kind="empty" title={title}>{children}</State>;
}
function MemoryError({ error, children }) {
  const [words, retry] = error.kind !== "note" && Array.isArray(children) ? children : [children, null];
  return <div className="state-inline" data-kind="error" data-mark="danger" role="alert" data-workspace-error={error.kind === "workspace" ? error.key : undefined}>
    <Icon name="lucide-circle-alert" size={14} /><div className="state-inline-text">{words}</div>{retry}
  </div>;
}
function MemoryRetry({ error, children }) { return <button type="button" className="ui-button" data-variant="secondary" data-size="sm" disabled={error.disabled} onClick={error.onRetry}>{children}</button>; }
function NativeMemoryDirectory({ menu, render, clear, ...props }) {
  return <MemoryDirectoryView {...props} Row={MemoryRow} List={MemoryList} State={MemoryState} Error={MemoryError} Retry={MemoryRetry}
    policy={{ hideEmptyOnFailure: true, status: "when-present", attach: "full", toggleOpenLabel: true }}
    classes={{ personalTitle: "library-memory-text", description: "library-clamp", badge: "chip", footnote: "library-footnote", status: "quiet" }}
    renderMenu={(row, label) => <Slot value={menu(row, label)} render={render} clear={clear} contents />} />;
}
export function mountMemoryDirectory(element, props) {
  const root = createRoot(element);
  root.render(createElement(NativeMemoryDirectory, props));
  return { update: next => root.render(createElement(NativeMemoryDirectory, next)), destroy: () => root.unmount() };
}
