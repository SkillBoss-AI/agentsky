import { ResourceItem } from "./resource-item.mjs";
import { html, useCallback, useEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { formatBytes, gitCommands, recordedFiles, recordedInstead, statusRows } from "./panel-model.mjs";
import { changedFiles } from "./diff-model.mjs";
import { DiffReader } from "./diff-panel.mjs";
import { FileReader } from "./file-readers.mjs";
import { diffstatTotals, diffstatTree, formatStat } from "./panel-tools-model.mjs";
import { BackButton, DiffCount, StatePanel, Tabs, Checkbox } from "./parts.mjs";
import { DISPLAY_MAP, placeViews } from "./web-display-map.mjs";
import { LOCALE, t } from "./i18n.mjs";
import { notify } from "./notices.mjs";

function useLoad(load, deps) {
  const [state, setState] = useState({ loading: true, value: null, error: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setState((now) => ({ ...now, loading: true, error: null }));
    load().then(
      (value) => { if (current) setState({ loading: false, value, error: null }); },
      (error) => { if (current) setState({ loading: false, value: null, error }); },
    );
    return () => { current = false; };
  }, [...deps, attempt]);
  return { ...state, reload: useCallback(() => setAttempt((count) => count + 1), []) };
}

function when(at) {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" });
}

function Note({ kind = "empty", icon = "file", title, children, action }) {
  return html`
    <${StatePanel} kind=${kind} icon=${icon} title=${title} action=${action}>${children}</${StatePanel}>
  `;
}

function Refusal({ error, onRetry, what, active = false }) {
  const starting = active && error.code === "session_parked";
  const asleep = !starting && error.code === "session_parked";
  const unsupported = error.code === "workspace_unsupported";
  return html`
    <${Note} kind=${starting ? "loading" : asleep ? "offline" : "error"} icon=${asleep ? "cloud" : "warning"} title=${starting ? t("This chat’s computer is starting up") : asleep ? t("This chat's computer is asleep") : unsupported ? t("{what} cannot be read here", { what }) : t("{what} could not be loaded", { what })}
      action=${unsupported ? null : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${onRetry}>${t("Try again")}</button>`}>
      ${starting ? t("Your chat is already running. Retry shortly; you do not need to send another message.") : error.message}
    <//>
  `;
}

/** Lines of text with their numbers, as a file is read. */
export function Lines({ lines, label }) {
  const [wrap, setWrap] = useState(false);
  return html`
    <div class="code-view">
      <div class="code-bar"><span>${label}</span><label><${Checkbox} checked=${wrap} onChange=${(event) => setWrap(event.target.checked)} /> ${t("Wrap lines")}</label></div>
      ${lines.length === 0 ? html`<${StatePanel}>${t("Empty file")}</${StatePanel}>` : html`<pre class=${`code ${wrap ? "is-wrapped" : ""}`} aria-label=${t("File content")}>${lines.map((line, index) => html`<div class="code-line" key=${index}><span class="code-number" aria-hidden="true">${index + 1}</span><span class="code-text">${line || " "}</span></div>`)}</pre>`}
    </div>
  `;
}

function Saver({ sessionId, source, path, label = t("Download") }) {
  const [state, setState] = useState(null);
  const save = async () => {
    setState({ busy: true });
    try {
      const result = await bridge.workspace.save({ sessionId, source, path });
      setState(result.saved ? { done: true } : null);
    } catch (cause) {
      setState({ error: cause.message });
    }
  };
  return html`
    <span class="saver">
      ${state?.error ? html`<${StatePanel} kind="error" inline>${state.error}</${StatePanel}>` : null}
      ${state?.done ? html`<span class="saver-done" role="status">${t("Saved")}</span>` : null}
      <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${state?.busy} aria-label=${t("Download {path}", { path })} onClick=${save}>${state?.busy ? html`<${Spinner} />` : label}</button>
    </span>
  `;
}

function FileView({ sessionId, source, file, onBack, active = true }) {
  const { loading, value, error, reload } = useLoad(() => bridge.workspace.read({ sessionId, source, path: file.path, sizeBytes: file.size }), [sessionId, source, file.path, file.stamp]);
  const download = () => bridge.workspace.save({ sessionId, source, path: file.path }).catch(() => {});
  return html`
    <div class="file-view">
      <div class="file-head">
        <${BackButton} label=${t("Back to the list")} tooltip=${t("Back")} onClick=${onBack} />
        <strong title=${file.path}>${file.path}</strong>
        <span class="file-meta">${formatBytes(value?.sizeBytes ?? file.size)}</span>
        <${Saver} sessionId=${sessionId} source=${source} path=${file.path} />
      </div>
      ${loading ? html`<${StatePanel} kind="loading">${t("Opening…")}</${StatePanel}>`
        : error ? (error.code === "file_too_large"
          ? html`<${Note} kind="error" icon="warning" title=${t("This file is too large to open here")}>${error.message}<//>`
          : html`<${Refusal} error=${error} onRetry=${reload} what=${t("This file")} />`)
        : value.kind === "large" ? html`<${Note} title=${t("This file is too large to read here")}>${t("Download it to open it.")}<//>`
        : html`<div class="file-reader" data-file-kind=${value.kind}><${FileReader} view=${value} covered=${!active} onSave=${download} /></div>`}
    </div>
  `;
}

function Crumbs({ root, path, onGo }) {
  const relative = path.startsWith(root) ? path.slice(root.length).replace(/^\/+/, "") : "";
  const parts = relative ? relative.split("/") : [];
  return html`
    <nav class="crumbs" aria-label=${t("Folder")}>
      <button type="button" class="link" onClick=${() => onGo("")}>${t("Folder")}</button>
      ${parts.map((part, index) => html`<span key=${index}><span aria-hidden="true">›</span><button type="button" class="link" onClick=${() => onGo(parts.slice(0, index + 1).join("/"))}>${part}</button></span>`)}
    </nav>
  `;
}

function WorkspaceFiles({ sessionId, thread, active, shown }) {
  const [directory, setDirectory] = useState("");
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(null);
  const [root, setRoot] = useState(null);
  const { loading, value, error, reload } = useLoad(() => bridge.workspace.list({ sessionId, path: directory, hidden }), [sessionId, directory, hidden, active]);
  useEffect(() => { if (value && directory === "") setRoot(value.path); }, [value, directory]);
  if (open) return html`<${FileView} sessionId=${sessionId} source="workspace" file=${open} active=${shown} onBack=${() => setOpen(null)} />`;
  const fallback = error ? recordedInstead(error, { starting: active }) : null;
  if (fallback) return html`<${RecordedFiles} thread=${thread} note=${fallback} />`;
  const entries = value ? [...value.entries].sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "directory" ? -1 : 1)) : [];
  const inside = (name) => (directory ? `${directory}/${name}` : name);
  return html`
    <div class="file-list">
      <div class="file-head">
        <${Crumbs} root=${root ?? value?.path ?? ""} path=${value?.path ?? ""} onGo=${setDirectory} />
        <label class="file-option"><${Checkbox} checked=${hidden} onChange=${(event) => setHidden(event.target.checked)} /> ${t("Hidden files")}</label>
        <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Refresh")} data-tooltip=${t("Refresh")} disabled=${loading} onClick=${reload}>${loading ? html`<${Spinner} />` : html`<${Icon} name="reload" />`}</button>
      </div>
      ${error ? html`<${Refusal} error=${error} onRetry=${reload} what=${t("These files")} active=${active} />`
        : !value ? html`<${StatePanel} kind="loading">${t("Reading the workspace…")}</${StatePanel}>`
        : entries.length === 0 ? html`<${Note} icon="folder" title=${t("This folder is empty")} />`
        : html`
          <ul class="rows" aria-label=${t("Files")}>
            ${entries.map((entry) => html`
              <${ResourceItem} key=${entry.name}>
                <button type="button" class="row" onClick=${() => (entry.type === "directory" ? setDirectory(inside(entry.name)) : setOpen({ path: inside(entry.name), size: entry.size, stamp: entry.mtime }))}>
                  <span class="library-thumb"><${Icon} name=${entry.type === "directory" ? "folder" : "file"} size=${18} /></span>
                  <span class="library-text"><strong>${entry.name}</strong><span>${[entry.type === "directory" ? "" : formatBytes(entry.size), when(entry.mtime)].filter(Boolean).join(" · ")}</span></span>
                </button>
              </${ResourceItem}>
            `)}
          </ul>
          ${value.truncated ? html`<p class="panel-foot">${t("Showing the first {limit} entries of this folder.", { limit: value.limit })}</p>` : null}
        `}
    </div>
  `;
}

export function SharedFiles({ sessionId, agentName, active = true }) {
  const [open, setOpen] = useState(null);
  const [saving, setSaving] = useState(false);
  const saveAll = async () => {
    setSaving(true);
    try { if ((await bridge.workspace.saveAll({ sessionId }))?.saved) notify(t("Saved")); }
    catch { notify(t("Could not save. Try again."), { tone: "danger" }); }
    finally { setSaving(false); }
  };
  const { loading, value, error, reload } = useLoad(() => bridge.workspace.shared({ sessionId }), [sessionId]);
  if (open) return html`<${FileView} sessionId=${sessionId} source="shared" file=${open} active=${active} onBack=${() => setOpen(null)} />`;
  if (error) return html`<${Note} kind="error" icon="warning" title=${t("Shared files could not be loaded")} action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${reload}>${t("Try again")}</button>`} />`;
  if (!value) return html`<${StatePanel} kind="loading">${t("Loading shared files…")}</${StatePanel}>`;
  if (!value.offered) return html`<${Note} title=${t("No shared files for this chat")}>${t("This chat has no shared folder to read.")}<//>`;
  return html`
    <div class="file-list">
      <div class="file-head"><span class="file-meta file-grow">${t("Files the agents in this chat share. Read-only here.")}</span>${value.files.length ? html`<button type="button" class="ui-button" data-variant="ghost" data-size="sm" aria-label=${t("Download all shared files")} data-save-all disabled=${saving} onClick=${saveAll}>${saving ? html`<${Spinner} />` : t("Download all")}</button>` : null}<button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Refresh")} data-tooltip=${t("Refresh")} disabled=${loading} onClick=${reload}>${loading ? html`<${Spinner} />` : html`<${Icon} name="reload" />`}</button></div>
      ${value.files.length === 0 ? html`<${Note} title=${t("No shared files yet")}>${t("When an agent saves a file to its shared folder, it appears here.")}<//>` : html`
        <ul class="rows" aria-label=${t("Shared files")}>
          ${value.files.map((file) => {
            const who = file.changedBy === "you" ? t("you") : file.changedBy ? agentName : null;
            return html`
              <${ResourceItem} key=${file.path}>
                <button type="button" class="row" onClick=${() => setOpen({ path: file.path, size: file.sizeBytes, stamp: file.updatedAt })}>
                  <span class="library-thumb"><${Icon} name="file" size=${18} /></span>
                  <span class="library-text"><strong>${file.path}</strong><span>${[formatBytes(file.sizeBytes), who ? t("Changed {when} by {who}", { when: when(file.updatedAt), who }) : t("Changed {when}", { when: when(file.updatedAt) })].join(" · ")}</span></span>
                </button>
              </${ResourceItem}>
            `;
          })}
        </ul>
      `}
    </div>
  `;
}

function RecordedFiles({ thread, note = null }) {
  const files = useMemo(() => recordedFiles(thread.items), [thread.items]);
  const [open, setOpen] = useState(null);
  const shown = files.find((file) => file.path === open);
  if (shown) {
    return html`
      <div class="file-view">
        <div class="file-head">
          <${BackButton} label=${t("Back to the list")} tooltip=${t("Back")} onClick=${() => setOpen(null)} />
          <strong title=${shown.path}>${shown.path}</strong>
        </div>
        ${shown.lines ? html`<${Lines} lines=${shown.lines} label=${t("Recorded write · Read-only")} />` : html`<${Note} title=${t("Only parts of this file were recorded")}>${t("The agent edited this file in place, so the conversation holds its changes but not the whole file.")}<//>`}
      </div>
    `;
  }
  const head = note ? html`<div class="file-head" data-recorded-instead><span class="file-meta file-grow" role="status">${note}</span></div>` : null;
  if (files.length === 0) return html`<div class="file-list">${head}<${Note} title=${t("Nothing written yet")}>${t("Files the agent writes or edits in this conversation are listed here, as the conversation recorded them.")}<//></div>`;
  return html`
    <div class="file-list">
      ${head ?? html`<div class="file-head"><span class="file-meta file-grow">${t("What the agent wrote in this conversation, as recorded. The files on its computer may have changed since.")}</span></div>`}
      <ul class="rows" aria-label=${t("Recorded files")}>
        ${files.map((file) => html`
          <li key=${file.path}>
            <button type="button" class="row" onClick=${() => setOpen(file.path)}>
              <${Icon} name="file" size=${15} /><span class="row-name">${file.path}</span><${DiffCount} added=${file.added} removed=${file.removed} />
            </button>
          </li>
        `)}
      </ul>
    </div>
  `;
}

const SOURCES = [["workspace", t("Folder")], ["shared", t("Shared")], ["recorded", t("Recorded")]];

/** The chat's files: the workspace of its computer, the files its agents share (with `sharedExtra` below them), and what the conversation recorded. */
export function FilesPanel({ chat, thread, agentName, payload, active = true, sharedExtra = null }) {
  const [source, setSource] = useState(payload?.source ?? "workspace");
  useEffect(() => { if (payload?.source) setSource(payload.source); }, [payload]);
  return html`
    <div class="files">
      <${Tabs} class="files-sources" size="sm" label=${t("Which files")} value=${source} onChange=${setSource} tabs=${SOURCES.map(([id, label]) => ({ id, label }))} />
      <div class="files-body">
        ${source === "workspace" ? html`<${WorkspaceFiles} key=${chat.sessionId} sessionId=${chat.sessionId} thread=${thread} shown=${active} active=${thread.status === "running" || thread.status === "provisioning"} />` : null}
        ${source === "shared" ? html`<div class="shared-tab"><${SharedFiles} key=${chat.sessionId} sessionId=${chat.sessionId} agentName=${agentName} active=${active} />${sharedExtra}</div>` : null}
        ${source === "recorded" ? html`<${RecordedFiles} thread=${thread} />` : null}
      </div>
    </div>
  `;
}

function Repository({ repo, diffOf, onOpen }) {
  const rows = statusRows(repo.status);
  const prefix = repo.path === "." || !repo.path ? "" : `${repo.path}/`;
  return html`
    <section class="repo" aria-label=${t("Repository {path}", { path: repo.path || t("workspace") })}>
      <header class="repo-head"><${Icon} name="folder" size=${15} /><strong>${repo.path === "." || !repo.path ? t("Folder") : repo.path}</strong><span class="row-meta">${rows.length === 0 ? t("No changes") : t("{count} changed", { count: rows.length })}</span></header>
      ${rows.length > 0 ? html`
        <ul class="rows rows-tight">
          ${rows.map((row) => {
            const recorded = diffOf(`${prefix}${row.path}`);
            const body = html`<span class=${`status status-${row.word.toLowerCase().replace(/\s+/g, "-")}`}>${t(row.word)}</span><span class="row-name">${row.path}</span>${row.staged ? html`<span class="row-meta">${t("Staged")}</span>` : null}${recorded ? html`<span class="row-meta">${t("View Diff")}</span>` : null}`;
            return html`<li key=${`${row.code}${row.path}`}>${recorded ? html`<button type="button" class="row" data-diff-open=${recorded} onClick=${() => onOpen(recorded)}>${body}</button>` : html`<div class="row">${body}</div>`}</li>`;
          })}
        </ul>
      ` : null}
      ${repo.stat ? html`<pre class="stat" aria-label=${t("Changed lines")}>${repo.stat}</pre>` : null}
    </section>
  `;
}

/** The Changes view of the Code tab, as the web's: every edited file as a directory tree with the lines written and replaced; a file opens in the Code view. */
export function ChangesView({ thread, onOpen }) {
  const changed = useMemo(() => changedFiles(thread.items), [thread.items]);
  const tree = useMemo(() => diffstatTree(changed), [changed]);
  const totals = diffstatTotals(tree);
  if (tree.length === 0) return html`<${StatePanel}>${t("No file changes yet — edit and write calls will appear here.")}</${StatePanel}>`;
  return html`
    <div class="changes">
      <div class="changes-head">
        <strong>${totals.files === 1 ? t("{count} file edited", { count: totals.files }) : t("{count} files edited", { count: totals.files })}</strong>
        <${DiffCount} added=${totals.additions} removed=${totals.deletions} />
      </div>
      <div class="change-tree" role="tree" aria-label=${t("Edited files")}><${ChangeTree} nodes=${tree} onSelect=${onOpen} /></div>
    </div>
  `;
}

/** A directory tree of edited files with each one's lines written and replaced; `onSelect(path)` opens a file. */
export function ChangeTree({ nodes, depth = 0, selected = null, onSelect = null }) {
  const [collapsed, setCollapsed] = useState(() => new Set());
  const toggle = (path) => setCollapsed((now) => {
    const next = new Set(now);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    return next;
  });
  return nodes.map((node) => {
    const indent = `padding-left:${depth * 12 + 8}px`;
    const stat = html`<span class=${`tree-stat ${node.additions && !node.deletions ? "is-added" : node.deletions && !node.additions ? "is-removed" : ""}`}>${formatStat(node.additions, node.deletions)}</span>`;
    if (!node.isDir) {
      const total = node.additions + node.deletions;
      const bar = total && !onSelect ? html`<span class="tree-bar" aria-hidden="true"><span class="is-added" style=${`width:${Math.round((node.additions / total) * 100)}%`}></span><span class="is-removed" style=${`width:${100 - Math.round((node.additions / total) * 100)}%`}></span></span>` : null;
      const body = html`<${Icon} name="lucide-file-code" size=${12} /><span class="tree-name">${node.name}</span>${bar}${stat}`;
      return onSelect
        ? html`<button type="button" key=${node.path} role="treeitem" class=${`tree-row ${selected === node.path ? "is-on" : ""}`} style=${indent} data-tooltip=${node.path} aria-current=${selected === node.path ? "page" : undefined} onClick=${() => onSelect(node.path)}>${body}</button>`
        : html`<div key=${node.path} role="treeitem" class="tree-row" style=${indent} data-tooltip=${node.path}>${body}</div>`;
    }
    const open = !collapsed.has(node.path);
    return html`
      <div key=${node.path} role="group">
        <button type="button" role="treeitem" class="tree-row tree-dir" style=${indent} aria-expanded=${open} aria-label=${`${open ? t("Collapse") : t("Expand")} ${node.name} — ${formatStat(node.additions, node.deletions)}`} onClick=${() => toggle(node.path)}>
          <span class=${`tree-chevron ${open ? "is-open" : ""}`}><${Icon} name="chevron" size=${11} /></span><${Icon} name=${open ? "lucide-folder-open" : "lucide-folder"} size=${12} /><span class="tree-name">${node.name}/</span>${stat}
        </button>
        ${open ? html`<${ChangeTree} nodes=${node.children} depth=${depth + 1} selected=${selected} onSelect=${onSelect} />` : null}
      </div>
    `;
  });
}

/**
 * The Code view, as the web's: the diff of one edited file (unified, side by
 * side, or the file as last written when a call wrote it whole), with line
 * comments sent to the agent as one review, and the edited files beside it.
 * `payload.path` brings a file forward.
 */
function CodeView({ chat, thread, payload }) {
  const changed = useMemo(() => changedFiles(thread.items), [thread.items]);
  const whole = useMemo(() => new Map(recordedFiles(thread.items).map((file) => [file.path, file.lines])), [thread.items]);
  const tree = useMemo(() => diffstatTree(changed), [changed]);
  const [picked, setPicked] = useState(payload?.path ?? null);
  useEffect(() => { if (payload?.path) setPicked(payload.path); }, [payload]);
  if (changed.length === 0) return html`<${StatePanel}>${t("No code changes yet — edit and write tool calls will appear here.")}</${StatePanel}>`;
  const totals = diffstatTotals(tree);
  const path = changed.some((file) => file.path === picked) ? picked : changed.at(-1).path;
  return html`
    <div class="code-panel">
      <div class="changes-head"><span class="file-meta">${totals.files === 1 ? t("+{additions} −{deletions} across {files} file", { additions: totals.additions, deletions: totals.deletions, files: totals.files }) : t("+{additions} −{deletions} across {files} files", { additions: totals.additions, deletions: totals.deletions, files: totals.files })}</span></div>
      <div class="code-split">
        <div class="code-diff"><${DiffReader} chat=${chat} files=${changed} path=${path} onSelect=${setPicked} working=${thread.status === "running" || thread.status === "provisioning"} contentOf=${(file) => whole.get(file) ?? null} /></div>
        <nav class="code-files" aria-label=${t("Files")}>
          <div class="code-files-head">${t("Files")}</div>
          <div class="change-tree" role="tree"><${ChangeTree} nodes=${tree} selected=${path} onSelect=${setPicked} /></div>
        </nav>
      </div>
    </div>
  `;
}

/** The views the Code tab always has, by the display map's view ids: one file's diff, and the tree of edited files. */
export const CODE_VIEWS = [{ id: "code", label: t(DISPLAY_MAP["view.code"].label) }, { id: "diffstat", label: t(DISPLAY_MAP["view.diffstat"].label) }];

/** The view a Code tab request asks for among `views`: `payload.view` when it names one, else the first offered
 *  (the Code view, unless the workspace switched the Code view plugin off). */
export function codeViewOf(payload, views) {
  return views.some((entry) => entry.id === payload?.view) ? payload.view : views[0]?.id ?? "code";
}

/** The Code area's one row of views, in the display map's order and words (`placeViews`), as the web draws it. */
export function codeSelector(views) {
  return placeViews("code", views.map((entry) => entry.id)).map(({ id, label }) => ({ id, label: t(label), icon: DISPLAY_MAP[`view.${id}`]?.icon }));
}

/**
 * The Code area's body, as the web's: Code (one file's diff), Changes (the tree of edited files), then `views`
 * (`{ id, render(context) }`: the repository, a pull request's review where the chat can take one, and the folder).
 * Which one shows is `payload.view`, chosen in the dock's one row beneath the strip (the tab's `views`), so the area
 * is named once, on the strip, and its modes once, in that row; `payload.path` picks a file.
 */
export function CodePanel({ views = [], ...context }) {
  const { chat, thread, payload, openTool } = context;
  const view = codeViewOf(payload, codeSelector([...CODE_VIEWS.filter((entry) => !(context.viewsOff ?? []).includes(entry.id)), ...views]));
  const extra = views.find((entry) => entry.id === view);
  return html`
    <div class="code-tab">
      ${extra ? extra.render(context)
        : view === "diffstat"
        ? html`<${ChangesView} thread=${thread} onOpen=${(path) => openTool?.("code", { view: "code", path })} />`
        : html`<${CodeView} chat=${chat} thread=${thread} payload=${payload} />`}
    </div>
  `;
}

/**
 * The Code tab's Repository view: the git and gh commands the agent ran, with what each
 * printed — a record, never the repository's current state — and, below, what
 * git reports in the workspace now. A recorded edit opens in the Code tab.
 */
export function RepositoryPanel({ chat, thread, openTool }) {
  const sessionId = chat.sessionId;
  const commands = useMemo(() => gitCommands(thread.items), [thread.items]);
  const changed = useMemo(() => changedFiles(thread.items), [thread.items]);
  const { loading, value, error, reload } = useLoad(() => bridge.workspace.changes({ sessionId }), [sessionId]);
  const fallback = error ? recordedInstead(error, { starting: thread.status === "running" || thread.status === "provisioning" }) : null;
  const diffOf = (path) => changed.find((file) => file.path === path || file.path.endsWith(`/${path}`))?.path ?? null;
  const before = useRef(thread.status);
  useEffect(() => {
    if (before.current !== "idle" && thread.status === "idle") reload();
    before.current = thread.status;
  }, [thread.status, reload]);
  return html`
    <div class="changes">
      ${commands.length === 0 ? html`<p class="panel-foot">${t("No git commands yet")}</p>` : html`
        <ol class="commands" aria-label=${t("Git command history")}>
          ${commands.map((entry) => html`
            <li key=${entry.id}>
              <div class="command"><span class=${`step-mark ${entry.status === "error" ? "is-error" : ""}`}>${entry.status === "executing" ? html`<${Spinner} />` : entry.status === "error" ? "✗" : entry.status === "cancelled" ? "⊘" : "✓"}</span><code>${entry.command}</code></div>
              ${entry.output ? html`<pre class="stat">${entry.output}</pre>` : null}
            </li>
          `)}
        </ol>
      `}
      <div class="file-head"><h2 class="panel-heading file-grow">${t("In the workspace now")}</h2><button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Refresh")} data-tooltip=${t("Refresh")} disabled=${loading} onClick=${reload}>${loading ? html`<${Spinner} />` : html`<${Icon} name="reload" />`}</button></div>
      ${fallback ? html`<p class="panel-foot" role="status" data-recorded-instead>${fallback}</p><${ChangesView} thread=${thread} onOpen=${(path) => openTool?.("code", { path })} />`
        : error ? html`<${Refusal} error=${error} onRetry=${reload} what=${t("Changes")} />`
        : !value ? html`<${StatePanel} kind="loading">${t("Asking git…")}</${StatePanel}>`
        : value.repos.length === 0 ? html`<${Note} icon="changes" title=${t("No git repository in this workspace")}>${t("When the agent works in a git repository, its uncommitted changes appear here.")}<//>`
        : html`${value.repos.map((repo) => html`<${Repository} key=${repo.path} repo=${repo} diffOf=${diffOf} onOpen=${(path) => openTool?.("code", { path })} />`)}${value.repos.length >= value.limit ? html`<p class="panel-foot">${t("Showing the first {limit} repositories.", { limit: value.limit })}</p>` : null}`}
    </div>
  `;
}
