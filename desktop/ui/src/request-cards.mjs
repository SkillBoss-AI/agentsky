import { useAttachments, AttachmentTile } from "./attachment-queue.mjs";
import { Button, Switch } from "./parts.mjs";
import { Icon } from "./icons.mjs";
import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridges from "./bridge.mjs";
import { openPage } from "./pages.mjs";
import { CreditsNotice } from "./notices.mjs";
import { isOutOfCredits } from "./rich-text.mjs";
import { questionReply } from "./thread.mjs";
import { AskCard } from "./ask-card.mjs";
import { BrowserHandoff } from "./browser-handoff.mjs";
import { handoffAsk } from "./handoff-model.mjs";
import { ChoiceQuestion } from "./question-card.mjs";
import { connectApp } from "./connect-app.mjs";
import { providedSecretMessage, secretValueProblem } from "./secret-request-model.mjs";
import { CREDENTIAL_ADDED, CREDENTIAL_SOMEONE, CREDENTIAL_TITLE, CREDENTIAL_WAITING, credentialAudience, credentialAudienceLine, credentialTitle } from "./web-credential-audience.mjs";
import { t } from "./i18n.mjs";
import { useSessionRunsContext } from "./run-streams.mjs";
import { askAddressee, askMayWithdraw, askReadOnlyWaiting, askClosure, askConnectOthers, askReconnect, askDeadlineDelay, askExpired, askFileLocked, askSecretLocked, askSecretView, askSpendAnswer, askSpendClosed, askSpendLine, askSpendSecondary, askSpendTerminalRefusal } from "./web-ask-card-model.mjs";

/// What an agent or the platform asks the person in a transcript, each on the
/// one `AskCard`: a question, a price or change to approve, an app or account
/// to connect, and a credential for the vault. Every answer goes through the
/// same bridge call it always has.

const bridge = bridges.artifacts;

const questionExpired = (question, now = Date.now()) => askExpired(question, now);

/// S1: an agent's held call. Approve runs it once, as the person; what it answered (a key, a checkout link) is shown
/// here once, to the person only.
function ConfirmQuestion({ question, closed, messageId }) {
  const [state, setState] = useState({ status: "idle", error: null, result: null, outcome: null });
  const expired = questionExpired(question);
  const done = closed || expired || !["idle", "sending"].includes(state.status);
  const decide = (decision) => {
    if (done || questionExpired(question)) return;
    setState({ status: "sending", error: null, result: null, outcome: null });
    bridges.transcript.decideConfirmation({ confirmationId: question.requestId, decision }).then(
      (answer) => setState({ status: answer?.confirmation?.status ?? "closed", error: null, result: answer?.result ?? null, outcome: answer?.confirmation?.outcome?.status ?? null }),
      (cause) => setState({ status: cause.code === "not_pending" ? "closed" : "idle", error: t(cause.message || "Your answer could not be saved. Try again."), result: null, outcome: null }),
    );
  };
  const shown = state.result === null || state.result === undefined ? null : JSON.stringify(state.result, null, 2);
  return html`
    <div class="line">
      <${AskCard} form="confirm" icon="lucide-shield-check" title=${question.question} label=${t("Confirm an agent's call")} data-question-message=${messageId} data-question=${question.requestId} data-confirm-request=${question.subject ?? ""} data-confirm-state=${done ? state.status : "open"}
        disabled=${state.status === "sending"}
        actions=${done ? [] : question.options.map((option) => ({ label: option.label, tooltip: option.description, secondary: option.id === "reject", onClick: () => decide(option.id === "approve" ? "approve" : "reject") }))}
        error=${state.error}
        status=${state.status === "sending" ? t("Saving your answer…")
          : state.status === "succeeded" ? t("Approved. It ran once, as you.")
          : state.status === "failed" ? t("Approved, but it failed (status {status}).", { status: String(state.outcome ?? "") })
          : state.status === "rejected" ? t("Rejected. Nothing ran.")
          : expired ? t("This request expired. Nothing ran.")
          : done ? t("This request is closed.")
          : t("Approve to run it once, as you. Its answer comes to you only.")}>
        ${shown ? html`<p class="question-status">${t("Shown once, to you only. Copy what you need now; the agent never sees it.")}</p><pre class="confirm-result" data-confirm-result>${shown}</pre>` : null}
      </${AskCard}>
    </div>
  `;
}

function SpendQuestion({ question, chat, closed, messageId }) {
  const [state, setState] = useState({ status: "idle", error: null });
  const reflection = question.kind === "reflection";
  const undoable = reflection && question.options.some((option) => option.id === "undo");
  const done = askSpendClosed(state.status, Boolean(closed));
  const line = askSpendLine({ status: state.status, closed: done, reflection });
  const answer = (optionId) => {
    if (closed || questionExpired(question)) return;
    setState({ status: "sending", error: null });
    bridges.transcript.answerSpend({ sessionId: chat.sessionId, requestId: question.requestId, optionId }).then(
      () => setState({ status: optionId, error: null }),
      (cause) => setState({ status: askSpendTerminalRefusal(reflection, cause.code) ? "closed" : "idle", error: t(cause.message || "Your answer could not be saved. Try again."), outOfCredits: isOutOfCredits(cause.code) }),
    );
  };
  return html`
    <div class="line">
      <${AskCard} form="confirm" icon=${reflection ? "lucide-shield-check" : "lucide-credit-card"} title=${question.question} label=${undoable ? t("Skill updated") : reflection ? t("Suggested improvement") : t("Price confirmation")} data-question-message=${messageId} data-question=${question.requestId} data-spend-request=${reflection ? undefined : question.subject ?? ""} data-reflection-request=${reflection ? question.subject ?? "" : undefined} data-spend-state=${done ? "closed" : "open"}
        disabled=${state.status === "sending" || !chat.sessionId}
        actions=${done ? [] : question.options.map((option) => ({ label: option.label, tooltip: option.description, secondary: askSpendSecondary(option.id), onClick: () => answer(askSpendAnswer(option.id)) }))}
        error=${state.error}
        status=${line === "undone" ? t("Undone. The previous version is back.")
          : line === "approved" ? t("Approved. It is written for the whole workspace.")
          : line === "dismissed" ? t("Dismissed. Nothing is written.")
          : line === "raised" ? t("Limit raised. The member's waiting work continues.")
          : line === "confirmed" ? t("Confirmed. You will not be asked again for this agent at this price.")
          : line === "declined" ? t("Not confirmed.")
          : line === "closed" ? t("This request is closed.")
          : line === "saving" ? t("Saving your answer…")
          : null}>
        ${state.outOfCredits && !done ? html`<${CreditsNotice} draft />` : null}
        ${done && !reflection && state.status !== "decline" && state.status !== "raise" && question.subject && chat.sessionId ? html`<p class="question-status"><button type="button" class="link" data-spend-fee-link onClick=${() => openPage("fee-dispute", { handle: question.subject, sessionId: chat.sessionId, chatId: chat.id })}>${t("See this price, or say the task was not completed")}</button></p>` : null}
      </${AskCard}>
    </div>
  `;
}

function useKeyVendor(vendor) {
  const [found, setFound] = useState(null);
  useEffect(() => {
    if (!vendor) return undefined;
    let live = true;
    bridges.vendors.list().then(
      (vendors) => { if (live) setFound((Array.isArray(vendors) ? vendors : []).find((offered) => offered.id === vendor && offered.offered) ?? null); },
      () => { if (live) setFound(null); },
    );
    return () => { live = false; };
  }, [vendor]);
  return found;
}

function ConnectQuestion({ question, busy, submit, account, messageId }) {
  const [started, setStarted] = useState(false);
  const [error, setError] = useState(null);
  const [key, setKey] = useState("");
  const [keyed, setKeyed] = useState({ status: "idle" });
  const vendor = useKeyVendor(account ? question.subject : null);
  const repair = account ? null : askReconnect(question.options ?? []);
  const reconnect = () => connectApp({ id: `app:${question.subject}`, name: question.subject }, {
    plugins: bridges.plugins,
    connectionId: repair.connectionId,
    openExternal: (url) => bridges.app.openExternal({ url }),
    onResult: (listener) => bridges.on("plugins:connect-result", listener),
    t,
  }).then((result) => { if (result.kind === "failed") throw new Error(result.message); });
  const connect = () => {
    if (questionExpired(question)) return;
    setError(null);
    const opened = account ? bridges.transcript.connectAccount() : repair ? reconnect() : bridges.connectors.connect({ app: question.subject });
    opened.then(() => setStarted(true), () => setError(t("Couldn't start the connection. Try again.")));
  };
  const connectKey = () => {
    if (questionExpired(question)) return;
    setError(null);
    setKeyed({ status: "sending" });
    bridges.vendors.connect({ vendor: vendor.id, key }).then(
      () => { setKey(""); setKeyed({ status: "connected" }); },
      (cause) => { setKeyed({ status: "idle" }); setError(cause?.message || t("Couldn't start the connection. Try again.")); },
    );
  };
  const reuse = account ? [] : (question.options ?? []).filter((option) => option.id.startsWith("use:"))
    .map((option) => ({ label: option.label, disabled: busy, onClick: () => submit({ optionId: option.id }) }));
  const others = (account ? askConnectOthers(question.options) : [{ id: "skip", label: t("Skip") }])
    .map((option) => ({ label: option.label, tooltip: option.description, secondary: true, disabled: keyed.status === "sending", onClick: () => submit({ optionId: option.id }) }));
  const frame = { title: question.question, label: account ? t("Connect an account") : t("Connect an app"), "data-question-message": messageId, "data-question": question.requestId, "data-connect-request": account ? undefined : question.subject, "data-account-request": account ? question.subject : undefined };
  if (account && vendor && keyed.status !== "connected") return html`
    <div class="line">
      <${AskCard} ...${frame} form="fill" icon="lucide-key-round" secret value=${key} onInput=${setKey} onSubmit=${connectKey}
        fieldLabel=${t("{name} account key", { name: vendor.name })} placeholder=${t("Paste your {name} account key", { name: vendor.name })}
        submitLabel=${keyed.status === "sending" ? t("Connecting…") : t("Connect")} disabled=${busy || keyed.status === "sending"} secondary=${others}
        error=${error} status=${t("Your message is saved.")} />
    </div>
  `;
  return html`
    <div class="line">
      <${AskCard} ...${frame} form="confirm" icon=${account ? "lucide-user" : "lucide-link"} disabled=${busy}
        actions=${keyed.status === "connected" ? [] : [...reuse, { label: account ? t("Open account settings") : repair?.option.label ?? question.options.find((option) => option.id === "connected")?.label ?? t("Connect"), secondary: reuse.length > 0, onClick: connect }, ...others]}
        error=${error}
        status=${keyed.status === "connected" ? t("Connected. This chat continues by itself.")
          : account ? t("Your message is saved.")
          : `${started ? `${t("Finish connecting in your browser.")} ` : ""}${repair ? t("This chat continues by itself once it is reconnected.") : t("This chat continues by itself once it is connected.")}`} />
    </div>
  `;
}

/** Files stay in the composer's queue until the same request accepts their references. */
function FileQuestion({ question, row, chat, busy, closed, controlled }) {
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(null);
  const [error, setError] = useState(null);
  const pending = useRef(false);
  const live = useRef(true);
  const current = useRef(null);
  current.current = { question, row, chat, busy, closed, controlled };
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const attachments = useAttachments(true, null, { multiple: question.input.multiple === true });
  const answer = row.fileAnswer && row.answer === "Files attached" ? t("Files attached") : row.answer ?? sent;
  const unavailable = () => {
    const latest = current.current;
    return !live.current || latest.busy || latest.closed || latest.controlled || latest.row.answer || latest.chat?.readOnly
      || !latest.chat?.sessionId || latest.row.cancelled || latest.question.cancelled || questionExpired(latest.question);
  };
  const locked = askFileLocked({ busy, sending, closed, controlled, answer, readOnly: chat?.readOnly, sessionId: chat?.sessionId });
  const submit = async () => {
    if (pending.current || sent || unavailable() || !attachments.staged.length) return;
    const expectedQuestion = question.rawQuestion;
    const expectedSnapshot = JSON.stringify(expectedQuestion);
    if (!expectedQuestion) return;
    pending.current = true;
    setSending(true);
    setError(null);
    try {
      const delivered = await attachments.deliver();
      if (!delivered.ok || !delivered.files.length || unavailable()
        || current.current.chat?.sessionId !== chat.sessionId
        || JSON.stringify(current.current.question.rawQuestion) !== expectedSnapshot) return;
      await bridges.transcript.answerRequest({ sessionId: chat.sessionId, requestId: question.requestId, fileIds: delivered.files.map((file) => file.id), expectedQuestion });
      attachments.commit(delivered.files);
      if (live.current) setSent(delivered.files.map((file) => file.name).join(", "));
    } catch {
      if (live.current) setError(t("Your answer could not be sent. Try again."));
    } finally {
      pending.current = false;
      if (live.current) setSending(false);
    }
  };
  return html`
    <div class="line">
      <${AskCard} title=${question.question} form=${answer || closed ? undefined : "file"} answer=${answer}
        data-question=${question.requestId} data-question-message=${row.item?.questionMessageId}
        multiple=${question.input.multiple === true} disabled=${locked} onFiles=${(files) => { if (!pending.current && !unavailable() && !sent) attachments.acceptFiles(files); }}
        error=${error || attachments.error} status=${closed}>
        ${!answer && !closed ? html`
          ${attachments.staged.length ? html`<div class="attachments" aria-label=${t("Attachments")}>${attachments.staged.map((file) => html`<${AttachmentTile} key=${file.id} file=${file} onRetry=${locked ? null : () => attachments.retry(file.id)} onRemove=${locked ? null : () => attachments.remove(file.id)} />`)}</div>` : null}
          <div class="question-actions"><${Button} size="sm" disabled=${locked || !attachments.staged.length} aria-busy=${sending || undefined} onClick=${submit}>${sending ? t("Sending…") : t("Send")}</${Button}></div>
        ` : null}
        ${controlled}
      </${AskCard}>
    </div>
  `;
}

/** What a browser hand-off asks, in one line: the agent's reason, or the site when it gave none. */
function handoffLine(question) {
  const { site, reason } = handoffAsk(question);
  if (reason) return reason;
  return site ? t("Finish a step in the agent's browser on {site}", { site }) : t("Finish a step in the agent's browser");
}

/** An agent's question, or one of the platform's own requests, answered in place. */
export function Question({ row, chat, onSend, busy }) {
  const { question } = row;
  const [sent, setSent] = useState(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [now, setNow] = useState(Date.now);
  const [holding, setHolding] = useState(false);
  const [withdrawn, setWithdrawn] = useState(false);
  useEffect(() => {
    const delay = askDeadlineDelay(question.expiresAt, Date.now());
    if (delay === null) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [question.expiresAt, now]);
  const closure = askClosure({ ...question, cancelled: Boolean(question.cancelled || row.cancelled || withdrawn) }, now);
  const closed = closure === "cancelled" ? t("This question is cancelled.") : closure === "expired" ? t("This question is expired.") : null;
  const [me, setMe] = useState(null);
  useEffect(() => {
    if (!question.requiredUserId) return undefined;
    let current = true;
    bridges.auth.state().then((auth) => { if (current) setMe(auth?.userId ?? null); }, () => {});
    return () => { current = false; };
  }, [question.requiredUserId]);
  const answer = row.answer ?? sent;
  const forSomeoneElse = question.controlled && (question.allowMultiple || !chat?.sessionId || (question.requiredUserId !== null && question.requiredUserId !== me));
  // F29: one person or anyone answers; everyone else reads the question as waiting for that person. Withdraw is for
  // the person whose run asked, the Session owner and workspace owners/admins.
  const runs = useSessionRunsContext();
  const reader = runs?.viewer?.userId ?? me;
  const open = !answer && !closed;
  const addressee = askAddressee(question.requiredUserId ?? null, reader);
  const asker = runs?.runs?.find((run) => run.runId === row.item?.runId)?.initiatorUserId ?? null;
  const mayWithdraw = Boolean(chat?.sessionId && !chat?.readOnly && open && askMayWithdraw({ viewerUserId: reader, askerUserId: asker, sessionOwnerId: runs?.viewer?.sessionOwnerId, workspaceRole: runs?.viewer?.workspaceRole }));
  const withdrawControl = mayWithdraw ? html`<${WithdrawQuestion} onWithdraw=${async () => {
    const result = await bridges.sessions.withdrawQuestion({ sessionId: chat.sessionId, requestId: question.requestId });
    if (result?.ok) setWithdrawn(true);
    return result;
  }} />` : null;
  const submit = (given) => {
    if (question.cancelled || row.cancelled || questionExpired(question)) { setNow(Date.now()); return; }
    const said = "text" in given ? given.text.trim() : (given.optionIds ?? [given.optionId]).map((id) => question.options.find((option) => option.id === id)?.label ?? id).join(", ");
    setError(null);
    setSending(true);
    setSent(said);
    const delivery = question.controlled
      ? bridges.transcript.answerRequest({ sessionId: chat.sessionId, requestId: question.requestId, ...("text" in given ? { text: given.text } : { optionId: given.optionId }) })
      : onSend(questionReply(question, given));
    Promise.resolve(delivery).then(
      () => setSending(false),
      () => { setSending(false); setSent(null); setError(t("Your answer could not be sent. Try again.")); },
    );
  };
  if (open && question.requiredUserId && runs && !runs.known) {
    return html`
      <div class="line" data-question-pending-reader>
        <${AskCard} icon="lucide-circle-help" title=${question.question} data-question=${question.requestId} data-question-message=${row.item?.questionMessageId}>
          ${question.options?.length ? html`<ul class="question-status">${question.options.map((option) => html`<li key=${option.id}>${option.label}</li>`)}</ul>` : null}
        </${AskCard}>
      </div>
    `;
  }
  if (askReadOnlyWaiting({ addressee, open })) {
    const name = question.requiredUserId ? runs?.names?.[question.requiredUserId] : undefined;
    return html`
      <div class="line" data-question-waiting-for=${question.requiredUserId}>
        <${AskCard} icon="lucide-user" title=${question.question} data-question=${question.requestId} data-question-message=${row.item?.questionMessageId}>
          ${question.options?.length ? html`<ul class="question-status">${question.options.map((option) => html`<li key=${option.id}>${option.label}</li>`)}</ul>` : null}
          <p class="question-status" role="status" data-question-read-only>${name ? t("Waiting for {name} to answer", { name }) : t("Waiting for an answer")}</p>
          ${withdrawControl}
        </${AskCard}>
      </div>
    `;
  }
  if (question.kind === "confirm") return html`<${ConfirmQuestion} question=${question} closed=${Boolean(closed)} messageId=${row.item?.questionMessageId} />`;
  if (question.kind === "spend" || question.kind === "reflection") return html`<${SpendQuestion} question=${question} chat=${chat} closed=${Boolean(answer || closed)} messageId=${row.item?.questionMessageId} />`;
  if ((question.kind === "connect_app" || question.kind === "connect_account") && question.subject && !answer && !closed) {
    return html`<${ConnectQuestion} question=${question} busy=${busy} submit=${submit} account=${question.kind === "connect_account"} messageId=${row.item?.questionMessageId} />`;
  }
  const controlled = forSomeoneElse ? html`
    <p class="question-status">${t("Only the assigned person can answer this one.")} <button type="button" class="link" onClick=${() => bridge.openOnWeb({ chatId: chat.id }).catch(() => {})}>${t("Answer it on agentsky.dev")}</button></p>
  ` : null;
  if (question.input?.type === "files") return html`<${FileQuestion} key=${`${chat?.sessionId ?? ""}:${question.requestId}`} question=${question} row=${row} chat=${chat} busy=${busy} closed=${closed} controlled=${controlled} />`;
  const handback = question.options?.find((option) => option.id === "done") ?? null;
  if (question.kind === "browser_handoff" && !answer && !closed && !forSomeoneElse) {
    const giveUp = question.options?.find((option) => option.id === "skip") ?? null;
    return html`
      <div class="line">
        <${AskCard} icon="lucide-globe" title=${handoffLine(question.question)} data-question=${question.requestId} data-question-message=${row.item?.questionMessageId} data-browser-handoff
          error=${error} status=${sending ? t("Sending…") : null}>
          <div class="question-actions">
            ${chat?.sessionId
              ? html`<${Button} size="sm" disabled=${busy || sending} onClick=${() => setHolding(true)}>${t("Take over")}<//>`
              : html`<button type="button" class="link" onClick=${() => bridge.openOnWeb({ chatId: chat.id }).catch(() => {})}>${t("Take over the browser on agentsky.dev")}</button>`}
            ${giveUp ? html`<${Button} size="sm" variant="ghost" disabled=${busy || sending} onClick=${() => submit({ optionId: giveUp.id })}>${giveUp.label === "I can't do this" ? t("I can't do this") : giveUp.label}<//>` : null}
          </div>
        </${AskCard}>
        ${holding ? html`<${BrowserHandoff} key=${`${chat.sessionId}:${question.requestId}`} sessionId=${chat.sessionId} requestId=${question.requestId} done=${!handback || sending}
          onClose=${() => setHolding(false)} onDone=${() => { setHolding(false); if (handback) submit({ optionId: handback.id }); }} />` : null}
      </div>
    `;
  }
  const handoff = question.kind === "browser_handoff" && !answer && !closed ? html`
    <p class="question-status" data-browser-handoff>${chat?.sessionId && !forSomeoneElse
      ? html`<${Button} size="sm" variant="secondary" disabled=${busy || sending} onClick=${() => setHolding(true)}>${t("Take over")}<//>`
      : html`<button type="button" class="link" onClick=${() => bridge.openOnWeb({ chatId: chat.id }).catch(() => {})}>${t("Take over the browser on agentsky.dev")}</button>`}</p>
    ${holding ? html`<${BrowserHandoff} key=${`${chat.sessionId}:${question.requestId}`} sessionId=${chat.sessionId} requestId=${question.requestId} done=${!handback || sending}
      onClose=${() => setHolding(false)} onDone=${() => { setHolding(false); if (handback) submit({ optionId: handback.id }); }} />` : null}
  ` : null;
  return html`
    <div class="line">
      <${ChoiceQuestion} messageId=${row.item?.questionMessageId} question=${question} answer=${answer} answered=${Boolean(row.answer && !row.pending)} closed=${closed}
        busy=${busy || sending} sending=${sending} error=${error} onSubmit=${submit} controlled=${controlled ?? handoff ?? withdrawControl} />
    </div>
  `;
}

/** Withdraw an open question (F29). A refusal shows the platform's words. */
function WithdrawQuestion({ onWithdraw }) {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);
  const withdraw = async () => {
    setBusy(true);
    setRefusal(null);
    try {
      const result = await onWithdraw();
      if (!result?.ok) setRefusal(result?.error ?? t("Couldn't withdraw the question. Try again."));
    } catch (cause) {
      setRefusal(cause?.message || t("Couldn't withdraw the question. Try again."));
    } finally {
      setBusy(false);
    }
  };
  return html`<div class="question-withdraw">
    <${Button} size="sm" variant="secondary" data-question-withdraw disabled=${busy} onClick=${withdraw}>${busy ? t("Withdrawing…") : t("Withdraw question")}</${Button}>
    ${refusal ? html`<p class="question-status is-error" role="alert">${refusal}</p>` : null}
  </div>`;
}

/** A credential request: the value goes to the vault, only a reference to the chat. A credential is used only in the
 *  turns of the person who saved it, so only the person asked gets the form; anyone else sees whom it waits for. */
export function SecretRequest({ row, chat, onSend, busy }) {
  const { request } = row;
  const [me, setMe] = useState(undefined);
  useEffect(() => {
    if (!request.forUserId) return undefined;
    let current = true;
    bridges.auth.state().then((auth) => { if (current) setMe(auth?.userId ?? null); }, () => { if (current) setMe(null); });
    return () => { current = false; };
  }, [request.forUserId]);
  if (credentialAudience(request, me) === "other") {
    const line = credentialAudienceLine(request, row.answered, { waiting: t(CREDENTIAL_WAITING), added: t(CREDENTIAL_ADDED), someone: t(CREDENTIAL_SOMEONE) });
    return html`<div class="line"><${AskCard} icon="lucide-key-round" title=${t("Credential request")} label=${t("Credential request")} data-secret-request=${request.requestId} data-secret-audience="other" status=${line} /></div>`;
  }
  return html`<${SecretRequestForm} row=${row} chat=${chat} onSend=${onSend} busy=${busy} />`;
}

function SecretRequestForm({ row, chat, onSend, busy }) {
  const { request } = row;
  const sessionId = chat?.sessionId ?? null;
  const [vault, setVault] = useState(null);
  const [value, setValue] = useState("");
  const [allowed, setAllowed] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [details, setDetails] = useState(false);
  const [state, setState] = useState({ phase: "pending", busy: false, error: null });
  const phase = row.answered ? "sent" : state.phase;
  useEffect(() => {
    if (!sessionId || row.answered || chat?.readOnly) return undefined;
    let live = true;
    bridges.transcript.vault({ sessionId }).then((answer) => { if (live) setVault({ available: answer?.available === true, names: Array.isArray(answer?.names) ? answer.names : [] }); }, () => { if (live) setVault({ available: false, names: [] }); });
    return () => { live = false; };
  }, [sessionId, row.answered, chat?.readOnly]);
  const tell = async () => {
    setState({ phase: "stored", busy: true, error: null });
    try {
      await onSend(providedSecretMessage(request));
      setState({ phase: "sent", busy: false, error: null });
    } catch {
      setState({ phase: "stored", busy: false, error: t("The agent was not told. Try again.") });
    }
  };
  const save = async () => {
    if (state.busy || !allowed || !vault?.available) return;
    const problem = secretValueProblem(request, value);
    if (problem) return setState({ phase: "pending", busy: false, error: t(problem) });
    setState({ phase: "pending", busy: true, error: null });
    try {
      await bridges.transcript.storeSecret({ sessionId, name: request.name, host: request.host, header: request.header, valueTemplate: request.valueTemplate, value });
    } catch (cause) {
      return setState({ phase: "pending", busy: false, error: cause?.message || t("Could not store the credential.") });
    } finally {
      setValue("");
      setAllowed(false);
    }
    await tell();
  };
  const taken = phase === "pending" && vault?.available && vault.names.includes(request.name);
  const locked = askSecretLocked({ busy, saving: state.busy, vaultAvailable: vault?.available, taken });
  const view = askSecretView({ phase, readOnly: chat?.readOnly, skipped });
  const destination = html`<span class="secret-request-where">${t("Sent only to")} <code>${request.host}</code> ${t("as the")} <code>${request.header}</code> ${t("header.")}</span>`;
  const frame = { icon: "lucide-key-round", title: credentialTitle(request, t(CREDENTIAL_TITLE)), label: t("Credential request"), "data-secret-request": request.requestId, "data-secret-state": phase };
  const card = view === "sent" ? html`<${AskCard} ...${frame} status=${t("Saved to Secrets. Reference sent to the conversation.")} />`
    : view === "stored" ? html`<${AskCard} ...${frame} form="confirm" disabled=${busy || state.busy} actions=${[{ label: state.busy ? t("Telling the agent…") : t("Tell the agent"), onClick: tell }]}
        error=${state.error} status=${t("Saved to Secrets. The agent has not been told yet.")} />`
    : view === "read-only" ? html`<${AskCard} ...${frame} status=${t("This conversation is read-only.")}><p class="question-status">${destination}</p></${AskCard}>`
    : view === "skipped" ? html`<${AskCard} ...${frame} form="confirm" actions=${[{ label: t("Add secret"), secondary: true, onClick: () => setSkipped(false) }]} status=${t("Not added. This request still needs a secret.")} />`
    : html`<${AskCard} ...${frame} form="fill" secret value=${value} onInput=${setValue} onSubmit=${save} disabled=${locked} submitDisabled=${!allowed}
        fieldLabel=${`${t("Value for")} ${request.name}`} placeholder=${t("Secret value")} submitLabel=${state.busy ? t("Saving…") : t("Add secret")}
        secondary=${[{ label: t("Skip"), disabled: state.busy, onClick: () => { setValue(""); setAllowed(false); setSkipped(true); } }]}
        lede=${request.reason ? html`<p class="question-status secret-request-reason">${request.reason}</p>` : null}
        consent=${html`
          <label class="secret-request-allow"><${Switch} size="sm" checked=${allowed} disabled=${locked} onChange=${setAllowed} />
            <span>${t("Allow")} <code>${request.host}</code></span></label>
        `}
        error=${state.error}
        status=${vault === null ? t("Loading your secrets…")
          : !vault.available ? t("This conversation has no vault to save into here. Answer it on agentsky.dev.")
          : taken ? html`${t("This name is already saved in this conversation's vault. Replace it, or ask the agent for a different name.")} <${Button} variant="link" size="sm" onClick=${() => openPage("settings", { section: "vaults" })}>${t("Open Vaults")}</${Button}>`
          : null}><div class="secret-request-details">
          <button type="button" class="secret-request-toggle" aria-expanded=${details ? "true" : "false"} onClick=${() => setDetails(!details)}><${Icon} name=${details ? "lucide-chevron-down" : "lucide-chevron-right"} size=${14} /><span>${t("Details")}</span></button>
          ${details ? html`<p class="question-status">${t("Encrypted in Secrets. Only a reference is shared in chat.")} ${destination}</p>` : null}
        </div></${AskCard}>`;
  return html`<div class="line">${card}</div>`;
}
