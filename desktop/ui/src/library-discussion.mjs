import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { Button, Dialog } from "./parts.mjs";
import { Composer } from "./composer.mjs";
import { Spinner } from "./icons.mjs";
import { t } from "./i18n.mjs";
import { auth, library as bridge, on } from "./bridge.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { createDiscussion, discussionThreads } from "./library-discussion-model.mjs";
import { composerVerbsIn } from "./web-composer-plan.mjs";

/** The canonical platform result's native discussion; legacy file identities are never inferred. */
export function PlatformDiscussion({ artifact, isCurrent = () => true }) {
  const [, update] = useState(0), owner = useRef(null);
  if (!owner.current) owner.current = createDiscussion({ id: artifact.id, bridge, changed: () => update(value => value + 1) });
  const model = owner.current, state = model.state(), scopeEpoch = useRef(0), renderedEpoch = scopeEpoch.current;
  const inScope = () => scopeEpoch.current === renderedEpoch && isCurrent();
  useEffect(() => {
    let live = true, generation = null, observed = false, workspace = currentWorkspace();
    void auth.state().then(value => { if (live && !observed) generation = value.generation; }, () => {});
    const offAuth = on("auth:changed", value => {
      observed = true;
      if (generation === null || value.generation !== generation) { scopeEpoch.current++; model.reset(); }
      generation = value.generation;
    });
    const offWorkspace = onWorkspaceChanged(next => { if (next !== workspace) { scopeEpoch.current++; model.reset(); } workspace = next; });
    return () => { live = false; scopeEpoch.current++; offAuth(); offWorkspace(); model.destroy(); };
  }, [model]);
  const available = ["platformArtifact", "platformComments", "addPlatformComment", "setPlatformThreadResolution", "cancelPlatformDiscussion"].every(key => typeof bridge[key] === "function");
  if (!available || !isCurrent()) return null;
  const snapshot = state.snapshot, parent = snapshot?.comments.find(row => row.id === state.replyTo);
  const historical = Boolean(snapshot && state.replyTo && (!parent || parent.version !== snapshot.version));
  const disabled = state.loading || state.busy || !snapshot || state.readOnly || state.needsRefresh;
  const threads = discussionThreads(snapshot?.comments ?? []), current = threads.filter(thread => thread.root.version === snapshot?.version), earlier = threads.filter(thread => thread.root.version !== snapshot?.version);
  const row = (comment, root = false) => {
    const replyParent = snapshot.comments.find(row => row.id === comment.parent_id);
    return html`<article data-comment-id=${comment.id}>
      <div class="discussion-meta"><strong>${comment.author}</strong><time datetime=${comment.created_at}>${new Date(comment.created_at).toLocaleString()}</time><span>${t("Version {version}", { version: comment.version })}</span>${root && comment.resolution?.resolved ? html`<span>${t("Resolved")}</span>` : null}</div>
      ${comment.parent_id ? html`<p class="discussion-parent">${t("Reply to {name}", { name: replyParent?.author ?? t("an earlier comment") })}${replyParent?.text ? html`<span>${replyParent.text}</span>` : null}</p>` : null}
      ${comment.target !== "overview" ? html`<p class="discussion-meta">${/^element:.*? "(.*)"$/s.exec(comment.target)?.[1] ?? comment.target}</p>` : null}
      <p class="discussion-text">${comment.text}</p>
      <div class="discussion-actions"><${Button} variant="ghost" size="sm" disabled=${disabled || comment.version !== snapshot.version} onClick=${() => inScope() && model.chooseReply(comment.id)}>${t("Reply")}<//>
      ${root && !comment.parent_id ? html`<${Button} variant="ghost" size="sm" disabled=${disabled} onClick=${() => inScope() && model.resolve(comment)}>${t(comment.resolution?.resolved ? "Reopen" : "Resolve")}<//>` : null}</div>
    </article>`;
  };
  const list = (rows, label) => html`<ol class="discussion-threads" aria-label=${t(label)}>${rows.map(thread => html`<li key=${thread.root.id}>${row(thread.root, true)}${thread.replies.map(({ comment, depth }) => html`<div key=${comment.id} class="discussion-reply" data-depth=${Math.min(depth, 3)}>${row(comment)}</div>`)}</li>`)}</ol>`;
  const draft = state.drafts[state.replyTo ? `reply:${state.replyTo}` : "new"] ?? "";
  const footer = html`<div class="discussion-composer">
    ${state.error ? html`<p role="alert" class="discussion-error">${t(state.error)}</p>` : null}
    ${historical ? html`<p class="quiet">${t("This reply belongs to an earlier version. Your draft is kept; start a new comment on the current version.")}</p>` : null}
    <${Composer} compact value=${draft} onChange=${(next) => { if (inScope()) model.edit(next.slice(0, 4000)); }} busy=${state.busy} sendDisabled=${disabled || historical} disabled=${state.busy || state.readOnly}
      ariaLabel=${state.replyTo ? t("Reply") : t("Comment on {name}", { name: snapshot?.name ?? artifact.name })}
      placeholder=${t(state.replyTo ? "Write a reply…" : "Leave feedback…")} focusKey=${state.focus}
      onSend=${() => (inScope() ? model.add() : false)}
      target=${state.replyTo ? { label: t("Reply to {name}", { name: parent?.author ?? t(state.loading ? "selected comment" : "an earlier comment") }), excerpt: parent?.text, onRemove: state.busy ? null : () => inScope() && model.chooseReply(null) } : null}
      verbs=${composerVerbsIn("discussion", t, { busy: state.busy, replying: Boolean(state.replyTo) })} />
    <div class="discussion-compose-context"><${Button} variant="ghost" size="sm" disabled=${state.busy || state.loading} onClick=${() => inScope() && model.refresh()}>${t("Refresh discussion")}<//></div>
  </div>`;
  return html`<${Button} variant="ghost" size="sm" aria-label=${t("Discussion for {name}", { name: artifact.name })} onClick=${() => inScope() && model.open()}>${t("Discussion")}<//>
    ${state.open ? html`<${Dialog} title=${t("Discussion")} description=${snapshot ? t("{name} · Version {version}", { name: snapshot.name, version: snapshot.version }) : artifact.name} size="wide" class="library-discussion" data-platform-discussion=${artifact.id} onClose=${() => inScope() && model.close()} footer=${footer}>
      ${state.loading ? html`<p role="status" class="quiet"><${Spinner} /> ${t("Loading discussion…")}</p>` : snapshot && threads.length === 0 ? html`<p class="quiet">${t("No comments yet. Leave feedback on this result.")}</p>` : html`
        ${current.length ? list(current, "Current version threads") : null}
        ${earlier.length ? html`<section class="discussion-history" aria-label=${t("Earlier versions")}><h3>${t("Earlier versions")}</h3><p class="quiet">${t("Replies stay with the version they were written on.")}</p>${list(earlier, "Earlier version threads")}</section>` : null}`}
    <//>` : null}`;
}
