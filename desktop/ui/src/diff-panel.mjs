import { workspacePath } from "./panel-tools-model.mjs";
import { html, useEffect, useMemo, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { BackButton, DiffCount, Notice, StatePanel, Tabs, Select } from "./parts.mjs";
import { copyText } from "./notices.mjs";
import { Composer } from "./composer.mjs";
import { readReview, reviewCurrent, reviewLocation, reviewMessage, shownLines, splitRows, writeReview } from "./diff-model.mjs";
import { t } from "./i18n.mjs";
import { composerVerbsIn } from "./web-composer-plan.mjs";

const VIEW_KEY = "diff-view";

function storage() {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

function rememberedView() {
  return storage()?.getItem(VIEW_KEY) === "split" ? "split" : "unified";
}

const MARKS = { add: "+", del: "−", ctx: "", note: "" };

function CommentButton({ entry, onComment, label }) {
  if (!onComment || entry.index < 0) return html`<span class="diff-gutter"></span>`;
  return html`<button type="button" class="diff-gutter diff-comment" aria-label=${t("Comment on {label}: {text}", { label, text: entry.line.text })} data-tooltip=${t("Comment")} onClick=${() => onComment(entry)}>+</button>`;
}

function Unified({ shown, onComment }) {
  return html`
    <pre class="diff-lines" data-diff-view="unified">${shown.map((entry, at) => html`
      <div key=${at} class=${`diff-line is-${entry.line.kind}`} data-diff-kind=${entry.line.kind}>
        <span class="code-number" aria-hidden="true">${entry.num ?? ""}</span>
        <span class="diff-mark" aria-hidden="true">${MARKS[entry.line.kind]}</span>
        ${entry.line.kind === "note" ? null : html`<${CommentButton} entry=${entry} onComment=${onComment} label="line" />`}
        <span class="code-text">${entry.line.text || " "}</span>
      </div>
    `)}</pre>
  `;
}

function SplitSide({ rows, side, onComment }) {
  return html`
    <pre class="diff-lines diff-side" data-diff-side=${side}>${rows.map((row, at) => {
      if (row.kind === "note") return html`<div key=${at} class="diff-line is-note"><span class="code-text">${row.text}</span></div>`;
      const entry = row[side];
      return html`
        <div key=${at} class=${`diff-line ${entry ? `is-${entry.line.kind}` : "is-absent"}`} data-diff-kind=${entry?.line.kind ?? "absent"}>
          ${entry ? html`<${CommentButton} entry=${entry} onComment=${onComment ? (picked) => onComment(picked, side) : null} label=${t("{side} line", { side })} />` : html`<span class="diff-gutter"></span>`}
          <span class="code-text">${entry?.line.text || " "}</span>
        </div>
      `;
    })}</pre>
  `;
}

/**
 * One recorded change: a collapsible head with its counts over its lines, unified
 * or side by side. Without `onComment` lines cannot be commented on; the chat
 * card and the Changes panel both draw edits through this.
 */
export function DiffHunk({ lines, index = 0, view = "unified", onComment = null }) {
  const [open, setOpen] = useState(true);
  const added = lines.filter((line) => line.kind === "add").length;
  const removed = lines.filter((line) => line.kind === "del").length;
  const shown = useMemo(() => shownLines(lines, lines.every((line) => line.kind === "add" || line.kind === "note")), [lines]);
  const rows = useMemo(() => (view === "split" ? splitRows(shown) : []), [shown, view]);
  return html`
    <section class="diff-hunk" data-diff-hunk=${index}>
      <button type="button" class="diff-hunk-head" aria-expanded=${open} onClick=${() => setOpen(!open)}>
        <${Icon} name="chevron" size=${11} /><span>${index === 0 ? t("Changes") : t("Change {number}", { number: index + 1 })}</span>
        <${DiffCount} added=${added} removed=${removed} />
      </button>
      ${!open ? null : view === "split" ? html`
        <div class="diff-split" data-diff-view="split">
          <${SplitSide} rows=${rows} side="left" onComment=${onComment} />
          <${SplitSide} rows=${rows} side="right" onComment=${onComment} />
        </div>
      ` : html`<${Unified} shown=${shown} onComment=${onComment ? (entry) => onComment(entry, entry.line.kind === "del" ? "left" : "right") : null} />`}
    </section>
  `;
}

function useReview(sessionId) {
  const [comments, setComments] = useState(() => readReview(storage(), sessionId));
  useEffect(() => { setComments(readReview(storage(), sessionId)); }, [sessionId]);
  const update = (next) => {
    setComments(next);
    writeReview(storage(), sessionId, next);
  };
  return [comments, update];
}

/**
 * One changed file as the conversation recorded it: every change the agent made
 * to it, unified or side by side, with comments on lines that are collected
 * into one review message for the agent. `files` is `changedFiles(items)`.
 * Without `onBack` there is no back button and no file picker (the host lists
 * the files); `contentOf(path)`, when given, offers the file as last written.
 */
export function DiffReader({ chat, files, path, onSelect, onBack = null, working, contentOf = null }) {
  const sessionId = chat.sessionId;
  const [view, setView] = useState(rememberedView);
  const [comments, setComments] = useReview(sessionId);
  const [pending, setPending] = useState(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const file = files.find((entry) => entry.path === path) ?? files[0];
  useEffect(() => { setPending(null); setDraft(""); }, [file?.path]);
  if (!file) return null;

  const choose = (next) => {
    setView(next);
    if (next !== "content") try { storage()?.setItem(VIEW_KEY, next); } catch {}
  };
  const content = contentOf ? contentOf(file.path) : null;
  const latest = file.sources.at(-1)?.callId;
  const commentOn = (hunkIndex) => (file.sources[hunkIndex]?.callId !== latest ? null : (entry, side) => {
    const source = file.sources[hunkIndex];
    const hunk = file.hunks[hunkIndex];
    setError(null);
    setDraft("");
    setPending({
      path: file.path, callId: source.callId, side, hunkIndex, lineIndex: entry.index, excerpt: entry.line.text,
      ...(source.wholeWrite && side === "right" && !hunk.some((line) => line.kind === "note") ? { line: entry.index + 1 } : {}),
    });
  });
  const add = (text) => {
    if (!text.trim() || !pending) return false;
    setComments([...comments, { id: `${Date.now().toString(36)}-${comments.length}`, anchor: pending, text: text.trim() }]);
    setPending(null);
    setDraft("");
    return true;
  };
  const stale = comments.some((comment) => !reviewCurrent(comment, files));
  const send = async () => {
    if (sending || comments.length === 0 || stale) return;
    setSending(true);
    setError(null);
    const sent = comments;
    try {
      await bridge.sessions.send({ chatId: chat.id, text: reviewMessage(sent) });
      setComments(readReview(storage(), sessionId).filter((comment) => !sent.some((entry) => entry.id === comment.id)));
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSending(false);
    }
  };
  const copy = () => void copyText(file.path, { done: t("Path copied") });

  return html`
    <div class="diff" data-diff-file=${file.path}>
      <div class="file-head">
        ${onBack ? html`<${BackButton} label=${t("Back to the changes")} tooltip=${t("Back")} onClick=${onBack} />` : null}
        ${onBack && files.length > 1 ? html`
          <${Select} class="diff-file" aria-label=${t("Changed file")} value=${file.path} onChange=${(event) => onSelect(event.target.value)}>
            ${files.map((entry) => html`<option key=${entry.path} value=${entry.path}>${workspacePath(entry.path)}</option>`)}
          </${Select}>
        ` : html`<strong title=${file.path}>${workspacePath(file.path)}</strong>`}
        <${DiffCount} added=${file.added} removed=${file.removed} />
        <button type="button" class="ui-button" data-variant="secondary" data-size="sm" aria-label=${t("Copy path")} onClick=${copy}>${t("Copy")}</button>
      </div>
      <${Tabs} class="diff-views" size="sm" label=${t("Diff view")} value=${view} onChange=${choose}
        tabs=${[{ id: "unified", label: t("Unified") }, { id: "split", label: t("Side by side") }, ...(contentOf ? [{ id: "content", label: t("File content") }] : [])]} />
      <div class="diff-body">
        ${view === "content" ? content ? html`<pre class="diff-lines" data-diff-view="content">${content.map((line, at) => html`<div key=${at} class="diff-line is-ctx"><span class="code-number" aria-hidden="true">${at + 1}</span><span class="code-text">${line || " "}</span></div>`)}</pre>`
          : html`<p class="panel-foot" role="status">${t("Only changed regions were recorded. Choose a diff view to read them.")}</p>`
          : html`${file.hunks.map((lines, index) => html`<${DiffHunk} key=${`${file.path}:${index}`} lines=${lines} index=${index} view=${view === "split" ? "split" : "unified"} onComment=${commentOn(index)} />`)}
        <p class="panel-foot">${t("The changes the agent's edits made, as the conversation recorded them. Lines can be commented on in the file's latest change.")}</p>`}
      </div>
      ${pending ? html`
        <div class="diff-comment-box" data-diff-comment-box>
          <${Composer} compact value=${draft} onChange=${setDraft} onSend=${add} placeholder=${t("What should change here?")} focusKey=${`${pending.path}:${pending.hunkIndex}:${pending.lineIndex}`}
            target=${{ label: reviewLocation(pending), excerpt: pending.excerpt, onRemove: () => setPending(null) }}
            verbs=${composerVerbsIn("diff_comment", t)} />
        </div>
      ` : null}
      ${comments.length > 0 ? html`
        <div class="diff-review" data-diff-review>
          <ul>
            ${comments.map((comment) => html`
              <li key=${comment.id} class=${reviewCurrent(comment, files) ? "" : "is-stale"}>
                <span class="file-meta">${reviewLocation(comment.anchor)}</span>
                <span class="diff-review-text">${comment.text}</span>
                <button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${t("Remove comment")} data-tooltip=${t("Remove")} onClick=${() => setComments(comments.filter((entry) => entry.id !== comment.id))}><${Icon} name="close" size=${11} /></button>
              </li>
            `)}
          </ul>
          ${stale ? html`<${Notice} tone="warning">${t("A commented change was updated since. Remove those comments to send the rest.")}</${Notice}>` : null}
          ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
          <div class="sheet-buttons">
            <span class="file-meta file-grow">${comments.length} ${comments.length === 1 ? "comment" : "comments"}${working ? t(" · the agent is working") : ""}</span>
            <button type="button" class="ui-button" data-variant="default" data-size="sm" data-diff-send disabled=${sending || stale || working} onClick=${send}>${sending ? html`<${Spinner} />` : t("Send Review")}</button>
          </div>
        </div>
      ` : null}
    </div>
  `;
}
