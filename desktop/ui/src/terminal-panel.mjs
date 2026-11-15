import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { openDockTab, registerDockTab } from "./dock.mjs";
import { t } from "./i18n.mjs";

const HISTORY_LIMIT = 200;

/**
 * Runs one command for the Terminal tab: in a cloud chat's sandbox, or in a chat on this Mac's own folder. Answers
 * `{ exit_code, stdout, stderr, truncated, timed_out }`.
 */
export function runTerminalCommand(chat, command) {
  return chat.local ? bridge.local.exec({ chatId: chat.id, command }) : bridge.workspace.exec({ sessionId: chat.sessionId, command });
}

/** The words that say where a Terminal tab runs: the chat's cloud computer or its folder on this Mac. */
export function terminalPlace(chat) {
  if (!chat.local) return t("Runs on this chat's cloud computer. Each command runs on its own; programs that wait for keys are not supported.");
  return t("Runs in {folder} on this Mac. Each command runs on its own; programs that wait for keys are not supported.", { folder: chat.localMeta?.folder ?? "~" });
}

function TerminalPanel({ chat, active }) {
  const [entries, setEntries] = useState([]);
  const [command, setCommand] = useState("");
  const [running, setRunning] = useState(false);
  const [recall, setRecall] = useState(null);
  const input = useRef(null);
  const end = useRef(null);
  useEffect(() => { if (active) input.current?.focus({ preventScroll: true }); }, [active]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [entries.length, running]);

  const typed = entries.map((entry) => entry.command);
  const submit = async (event) => {
    event.preventDefault();
    const text = command.trim();
    if (!text || running) return;
    if (text === "clear") {
      setEntries([]);
      setCommand("");
      return;
    }
    setRunning(true);
    setCommand("");
    setRecall(null);
    try {
      const answer = await runTerminalCommand(chat, text);
      setEntries((current) => [...current, { command: text, ...answer }].slice(-HISTORY_LIMIT));
    } catch (cause) {
      setEntries((current) => [...current, { command: text, failed: cause?.message || t("That command could not be run.") }].slice(-HISTORY_LIMIT));
    } finally {
      setRunning(false);
      requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    }
  };
  const onKeyDown = (event) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    if (typed.length === 0) return;
    event.preventDefault();
    const at = recall === null ? typed.length : recall;
    const next = event.key === "ArrowUp" ? Math.max(0, at - 1) : Math.min(typed.length, at + 1);
    setRecall(next === typed.length ? null : next);
    setCommand(next === typed.length ? "" : typed[next]);
  };

  return html`
    <div class="terminal" data-terminal>
      <p class="terminal-place">${terminalPlace(chat)}</p>
      <div class="terminal-log" role="log" aria-live="polite">
        ${entries.map((entry, index) => html`
          <div key=${index} class="terminal-entry" data-terminal-entry>
            <div class="terminal-command"><span aria-hidden="true">$</span> ${entry.command}</div>
            ${entry.failed ? html`<pre class="terminal-error">${entry.failed}</pre>` : html`
              ${entry.stdout ? html`<pre class="terminal-out">${entry.stdout}</pre>` : null}
              ${entry.stderr ? html`<pre class="terminal-error">${entry.stderr}</pre>` : null}
              ${entry.timed_out ? html`<p class="terminal-note">${t("Stopped after two minutes.")}</p>` : null}
              ${entry.truncated ? html`<p class="terminal-note">${t("Output was cut short.")}</p>` : null}
              ${entry.exit_code ? html`<p class="terminal-note" data-terminal-exit>${t("Exited with {code}", { code: entry.exit_code })}</p>` : null}`}
          </div>`)}
        ${running ? html`<p class="terminal-note" role="status">${t("Running…")}</p>` : null}
        <span ref=${end}></span>
      </div>
      <form class="terminal-input" onSubmit=${submit}>
        <span aria-hidden="true">$</span>
        <input ref=${input} value=${command} disabled=${running} aria-label=${t("Command")} placeholder=${t("Type a command and press Return")}
          autocapitalize="off" autocorrect="off" spellcheck=${false} onInput=${(event) => setCommand(event.target.value)} onKeyDown=${onKeyDown} />
      </form>
    </div>
  `;
}

const hasTerminal = ({ chat }) => Boolean(chat) && !chat.readOnly && (Boolean(chat.local) || Boolean(chat.sessionId));

registerDockTab({ id: "terminal", order: 120, title: t("Terminal"), icon: "lucide-terminal", flush: true, optIn: true, shortcut: "⌃`", available: hasTerminal, render: (context) => html`<${TerminalPanel} key=${context.chat.id} chat=${context.chat} active=${context.active} />` });

window.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.repeat || !event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.code !== "Backquote") return;
  event.preventDefault();
  openDockTab("terminal");
});
