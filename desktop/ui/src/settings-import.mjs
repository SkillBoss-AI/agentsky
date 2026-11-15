import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Button, StatePanel, Section, SettingRow } from "./parts.mjs";
import { ImportSetupDialog } from "./setup.mjs";
import { openPage } from "./pages.mjs";
import { Spinner } from "./icons.mjs";
import { ago } from "./browser-logins-model.mjs";
import { copyText } from "./notices.mjs";
import { CONTINUE_OPENER } from "./web-app-copy.mjs";
import { continueAgentType } from "./settings-import-model.mjs";
import { importLabel, importState, importPromptLive } from "./web-import-state.mjs";
import { t } from "./i18n.mjs";
import { harnessName, isLocalHarness } from "../../src/shared/local-run.cjs";

const POLL_MS = 2000;
const LIST_MS = 5000;

/** Minutes and seconds left until `expiresAt`, as the web counts down. */
export function countdown(expiresAt, now) {
  const remaining = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000));
  return `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
}

/**
 * Settings → This Mac → Import from a local agent. Copy Prompt mints a
 * one-time prompt and puts it on the clipboard; pasted into the agent already
 * running on this Mac, it finds its own transcript and sends it here. The row
 * watches it land; imports waiting to be continued (`openStarted`) are listed
 * below it.
 */
export function ImportSessions({ openStarted }) {
  const [view, setView] = useState({ kind: "idle" });
  const [now, setNow] = useState(Date.now());
  const [imports, setImports] = useState([]);
  const pending = useRef(false);
  const [listError, setListError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  const refresh = useCallback(() => bridge.imports.list().then((next) => { setImports(next); setListError(null); }, () => setListError(t("Couldn't load imported chats."))), []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, LIST_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const minted = view.kind === "ready" || view.kind === "receiving" ? view.minted : null;
  useEffect(() => {
    if (!minted) return undefined;
    const tick = setInterval(() => setNow(Date.now()), 500);
    let live = true;
    let checking = false;
    const poll = setInterval(() => {
      if (checking) return;
      checking = true;
      bridge.imports.status({ id: minted.traceId }).then((status) => {
        if (!live) return;
        setError(null);
        if (status.error) setView({ kind: "failed", reason: t("Import failed. Copy a new prompt to try again.") });
        else if (status.status === "COMPLETE" && status.environment === "uploading") setView({ kind: "receiving", minted, folder: true });
        else if (status.status === "COMPLETE") { setView({ kind: "done" }); void refresh(); }
        else if (status.status === "STREAMING") setView({ kind: "receiving", minted });
      }, () => { if (live) setError(t("Could not check progress. Retrying automatically.")); }).finally(() => { checking = false; });
    }, POLL_MS);
    return () => { live = false; clearInterval(tick); clearInterval(poll); };
  }, [minted?.traceId]);
  useEffect(() => {
    if (view.kind === "ready" && !importPromptLive(view.minted.expiresAt, now)) setView({ kind: "expired" });
  }, [now, view]);

  const copy = async () => {
    if (pending.current) return;
    pending.current = true;
    setError(null);
    let next = view.kind === "ready" && importPromptLive(view.minted.expiresAt, Date.now()) ? view.minted : null;
    if (!next) {
      setView({ kind: "minting" });
      try {
        next = await bridge.imports.mint({ harness: "claude_code" });
      } catch (cause) {
        setView({ kind: "failed", reason: t("Could not make an import prompt. Try again.") });
        pending.current = false;
        return;
      }
    }
    setNow(Date.now());
    setView({ kind: "ready", minted: next });
    try {
      if (!(await copyText(next.script, { done: t("Prompt copied") }))) setError(t("Couldn't copy the prompt. Try again."));
    } finally { pending.current = false; }
  };
  const proceed = async (item) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(item.id);
    setError(null);
    try {
      const listed = imports.some((entry) => entry.id === item.id) ? imports : await bridge.imports.list().catch(() => imports);
      const started = await bridge.sessions.start({ agentType: continueAgentType(listed, item.id), text: CONTINUE_OPENER, importId: item.id });
      await openStarted(started.id);
    } catch { setError(t("Could not continue this chat. Try again.")); } finally { pending.current = false; setBusy(null); }
  };
  const discard = async (item) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(item.id);
    setError(null);
    try {
      const { discarded } = await bridge.imports.discard({ id: item.id });
      if (discarded) {
        setImports((list) => list.filter((entry) => entry.id !== item.id));
        if (minted?.traceId === item.id) setView({ kind: "idle" });
      }
    } catch { setError(t("Could not discard this import. Try again.")); void refresh(); } finally { pending.current = false; setBusy(null); }
  };

  const received = imports.filter((item) => item.status !== "PENDING");
  const meta = {
    idle: t("Paste it into the agent on this Mac"),
    minting: t("Paste it into the agent on this Mac"),
    ready: minted ? t("Copied · expires in {time}", { time: countdown(minted.expiresAt, now) }) : "",
    receiving: view.folder ? t("Uploading the working folder…") : t("Receiving the chat…"),
    done: t("Imported. Continue it below."),
    expired: t("Prompt expired. Copy a new one."),
    failed: view.reason,
  }[view.kind];
  return html`
    <${Section} data-import-sessions>
      <div class="setting" data-import-prompt=${view.kind} aria-live="polite">
        <div class="setting-text">
          <strong data-tooltip=${t("The prompt works once, for 30 minutes. You can leave this page while it imports.")}>${t("Import from a local agent")}</strong>
          <span class=${view.kind === "failed" || error ? "is-alert" : ""}>${error ?? meta}</span>
        </div>
        ${view.kind === "receiving"
          ? html`<${Spinner} />`
          : html`<${Button} variant="secondary" size="sm" disabled=${view.kind === "minting"} data-import-copy onClick=${copy}>${view.kind === "minting" ? html`<${Spinner} />` : view.kind === "failed" ? t("Try Again") : t("Copy prompt")}</${Button}>`}
      </div>
      ${received.map((item) => {
        const state = importState(item);
        const agent = isLocalHarness(item.harness) ? harnessName(item.harness) : item.harness?.replaceAll("_", " ") ?? t("Local agent");
        const title = importLabel(item, t("{agent} chat", { agent }));
        return html`
          <div class="setting" key=${item.id} data-import-id=${item.id}>
            <div class="setting-text"><strong>${title}</strong><span data-tooltip=${new Date(item.createdAt).toLocaleString()}>${agent} · ${t(state.label)} · ${ago(item.createdAt)}</span></div>
            ${state.ready
              ? html`<${Button} variant="secondary" size="sm" disabled=${busy !== null} onClick=${() => proceed(item)}>${busy === item.id ? html`<${Spinner} />` : t("Continue chat")}</${Button}>`
              : null}
            <${Button} variant="secondary" size="sm" disabled=${busy !== null || state.busy} onClick=${() => discard(item)}>${t("Discard…")}</${Button}>
          </div>
        `;
      })}
      ${listError ? html`<${StatePanel} kind="error" inline action=${html`<${Button} variant="secondary" size="sm" onClick=${refresh}>${t("Try again")}</${Button}>`}>${listError}</${StatePanel}>` : null}
    </${Section}>
  `;
}

/** Import and ongoing sync share one entry without duplicating their owners. */
export function ImportHub({ openStarted }) {
  const [setupOpen, setSetupOpen] = useState(false);
  return html`
    <section>
      <h3 class="settings-heading">${t("Bring your setup")}</h3>
      <${Section}>
        <${SettingRow} title=${t("Skills and instructions")} description=${t("Review what to bring from agents on this Mac.")}>
          <${Button} size="sm" variant="secondary" onClick=${() => setSetupOpen(true)}>${t("Review setup")}</${Button}>
        </${SettingRow}>
        <${SettingRow} title=${t("Keep work in sync")} description=${t("Manage ongoing chat, folder and setup updates.")}>
          <${Button} size="sm" variant="secondary" onClick=${() => openPage("settings", { section: "sync" })}>${t("Manage sync")}</${Button}>
        </${SettingRow}>
      </${Section}>
    </section>
    <section><h3 class="settings-heading">${t("Import chats")}</h3><${ImportSessions} openStarted=${openStarted} /></section>
    ${setupOpen ? html`<${ImportSetupDialog} onClose=${() => setSetupOpen(false)} />` : null}
  `;
}
