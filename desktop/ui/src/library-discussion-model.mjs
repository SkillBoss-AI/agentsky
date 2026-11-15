/** Groups every reply depth once, retaining historical orphans without recursion. */
export function discussionThreads(comments) {
  const known = new Set(comments.map(row => row.id)), children = new Map(), seen = new Set(), threads = [];
  for (const row of comments) if (row.parent_id) children.set(row.parent_id, [...(children.get(row.parent_id) ?? []), row]);
  const add = root => {
    if (seen.has(root.id)) return;
    seen.add(root.id);
    const replies = [], pending = [...(children.get(root.id) ?? [])].reverse().map(comment => ({ comment, depth: 1 }));
    while (pending.length) {
      const next = pending.pop();
      if (seen.has(next.comment.id)) continue;
      seen.add(next.comment.id); replies.push(next);
      for (const comment of [...(children.get(next.comment.id) ?? [])].reverse()) pending.push({ comment, depth: next.depth + 1 });
    }
    threads.push({ root, replies });
  };
  for (const row of comments) if (!row.parent_id || !known.has(row.parent_id)) add(row);
  for (const row of comments) add(row);
  return threads;
}

const UNKNOWN = "The change may have been saved. Refresh this discussion and check before sending again. Your draft is kept.";

/** Owns one renderer's transient canonical discussion, drafts and cancellable request lifetime. */
export function createDiscussion({ id, bridge, changed, requestId = () => crypto.randomUUID() }) {
  let state = { open: false, snapshot: null, loading: false, busy: false, readOnly: false, needsRefresh: false, error: null, replyTo: null, drafts: {}, focus: 0 };
  let epoch = 0, retired = false;
  const requests = new Set();
  const patch = delta => { state = { ...state, ...delta }; if (!retired) changed(state); };
  const cancel = () => {
    epoch++;
    for (const requestId of requests) void bridge.cancelPlatformDiscussion({ requestId }).catch(() => {});
    requests.clear();
  };
  const invoke = async (method, body) => {
    const key = requestId(); requests.add(key);
    try { return await bridge[method]({ requestId: key, id, ...body }); }
    finally { requests.delete(key); }
  };
  const load = async (refresh = false) => {
    if (state.loading || state.busy || !state.open || retired) return;
    const generation = epoch;
    patch({ snapshot: null, loading: true, ...(state.needsRefresh || state.readOnly ? {} : { error: null }) });
    try {
      const [metadata, discussion] = await Promise.all([invoke("platformArtifact"), invoke("platformComments")]);
      if (generation !== epoch || retired) return;
      const failed = [metadata, discussion].find(answer => !answer?.ok);
      if (failed) {
        const status = failed.error?.status;
        patch({ error: status === 401 ? "Sign in again to open this discussion. Your draft is kept." : status === 403 ? "You cannot read this discussion with your current access. Your draft is kept." : status === 404 ? "This discussion is no longer available. Your draft is kept." : "This discussion could not be loaded. Your draft is kept." });
        return;
      }
      const artifact = metadata.value?.artifact, comments = discussion.value?.comments;
      if (artifact?.id !== id || !Number.isSafeInteger(artifact.version) || ["consumer_adopted", "execution"].includes(artifact.origin) && artifact.version < 1 || !Array.isArray(comments)) throw Error("Invalid discussion response");
      const readOnly = artifact.origin === "execution" && artifact.can_discuss !== true;
      patch({ snapshot: { name: artifact.name, version: artifact.version, comments }, ...(refresh ? { needsRefresh: false, readOnly, error: null } : {}),
        ...(readOnly ? { readOnly: true, error: "This discussion is read-only with your current access. Your draft is kept." } : {}) });
    } catch {
      if (generation === epoch && !retired) patch({ error: "This discussion could not be loaded. Your draft is kept." });
    } finally { if (generation === epoch && !retired) patch({ loading: false }); }
  };
  const write = async (method, body, draftKey) => {
    if (!state.open || retired || state.busy || state.loading || !state.snapshot || state.readOnly || state.needsRefresh) return;
    const generation = epoch;
    patch({ busy: true, error: null });
    try {
      const result = await invoke(method, body);
      if (generation !== epoch || retired) return;
      if (!result?.ok) {
        const status = result?.error?.status;
        if (result?.outcome === "unknown") patch({ needsRefresh: true, error: UNKNOWN });
        else if (status === 403) patch({ readOnly: true, error: "This discussion is read-only with your current access. Your draft is kept." });
        else if (status === 401 || status === 404) patch({ snapshot: null, error: status === 401 ? "Sign in again to open this discussion. Your draft is kept." : "This discussion is no longer available. Your draft is kept." });
        else if (status === 409) patch({ needsRefresh: true, error: "The result or discussion changed. Refresh before trying again. Your draft is kept." });
        else if (result?.error?.kind === "scope_changed") patch({ snapshot: null, needsRefresh: true, error: "Your account or workspace changed. Reopen this discussion." });
        else patch({ error: "This change was not saved. Check your comment and try again. Your draft is kept." });
        return;
      }
      const comment = result.value?.comment;
      if (!comment?.id || !state.snapshot) throw Error("Invalid saved response");
      const rows = state.snapshot.comments;
      patch({ snapshot: { ...state.snapshot, comments: rows.some(row => row.id === comment.id) ? rows.map(row => row.id === comment.id ? comment : row) : [...rows, comment] },
        ...(draftKey !== undefined ? { drafts: { ...state.drafts, [draftKey]: "" }, focus: state.focus + 1 } : {}) });
    } catch {
      if (generation === epoch && !retired) patch({ needsRefresh: true, error: UNKNOWN });
    } finally { if (generation === epoch && !retired) patch({ busy: false }); }
  };
  return {
    state: () => state,
    open() { if (retired) return; patch({ open: true }); return load(); },
    close() { cancel(); patch({ open: false, loading: false, busy: false, ...(state.busy ? { needsRefresh: true, error: UNKNOWN } : {}) }); },
    reset() { cancel(); patch({ open: false, snapshot: null, loading: false, busy: false, readOnly: false, needsRefresh: false, error: null, replyTo: null, drafts: {} }); },
    destroy() { retired = true; cancel(); },
    refresh() { return load(true); },
    chooseReply(replyTo) { if (!state.busy) patch({ replyTo, focus: state.focus + 1 }); },
    edit(text) { patch({ drafts: { ...state.drafts, [state.replyTo ? `reply:${state.replyTo}` : "new"]: text } }); },
    add() {
      const key = state.replyTo ? `reply:${state.replyTo}` : "new", text = (state.drafts[key] ?? "").trim(), snapshot = state.snapshot;
      if (!text || text.length > 4000 || !snapshot || state.replyTo && !snapshot.comments.some(row => row.id === state.replyTo && row.version === snapshot.version)) return;
      return write("addPlatformComment", { text, base_version: snapshot.version, ...(state.replyTo ? { parent_id: state.replyTo } : {}) }, key);
    },
    resolve(comment) {
      if (comment.parent_id || !state.snapshot) return;
      return write("setPlatformThreadResolution", { commentId: comment.id, resolved: !comment.resolution?.resolved, base_version: state.snapshot.version, base_resolution_version: comment.resolution?.version ?? 0 });
    },
  };
}
