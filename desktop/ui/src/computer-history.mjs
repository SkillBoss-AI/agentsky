import { html, useEffect, useMemo, useRef, useState } from "htm/preact/standalone";
import { chats as chatsBridge, computerHistory as history, on } from "./bridge.mjs";
import { Badge, Button, ChatLink, Chip, ConfirmDialog, Dialog, Input, Notice, StatePanel, Switch, Tabs, Section, Select, SettingRow } from "./parts.mjs";
import { showMenu } from "./menu.mjs";
import { Spinner } from "./icons.mjs";
import { askPrompt, historyAppName, historyText, rangeBounds, statusWords, uploadWords } from "./computer-history-model.mjs";
import { NotCaptured } from "./not-captured.mjs";
import { t } from "./i18n.mjs";
import { failureCopy } from "./web-failure-copy.mjs";

const LOAD_FAILED = "Couldn't load computer history.";

const when = (value) => value ? new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : null;
const clock = (value) => new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const dayKey = (value) => new Date(value).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const LIMITS = [12, 48, 144];
const EVERYTHING = { defaultApplicationBehavior: "observe", defaultURLBehavior: "observe", allowlist: [], blocklist: [] };

const LEVEL = {
  linked: { label: t("Linked"), tone: "neutral", hint: t("You linked this") },
  direct: { label: t("Linked · agent run"), tone: "neutral", hint: t("An agent in this chat was using the Mac") },
  matched: { label: t("Matched"), tone: "neutral", hint: t("Same AgentSky address") },
};

function AppMark({ app, icons }) {
  const icon = icons?.get(app.bundleIdentifier ?? app.bundleID);
  return icon ? html`<img src=${icon} alt="" width="16" height="16" class="history-app-icon" />` : html`<span class="history-app-icon is-blank" aria-hidden="true"></span>`;
}

function AppMenu({ app, icons, onFilter, onExclude, onClearSession }) {
  const open = (event) => void showMenu({ anchor: event.currentTarget.getBoundingClientRect(), label: app.name, rows: [
    { label: t("Show only {name}", { name: app.name }), action: () => onFilter(app) },
    { label: t("Stop recording {name}", { name: app.name }), action: () => onExclude(app) },
    { separator: true },
    { label: t("Delete {name}'s last session…", { name: app.name }), danger: true, action: () => onClearSession(app) },
  ] });
  return html`<${Chip} aria-haspopup="menu" onClick=${open} class="history-app"><${AppMark} app=${app} icons=${icons} />${historyAppName(app.name)}</${Chip}>`;
}

function Row({ row, icons, open, appActions }) {
  const links = (row.links ?? []).filter((link) => LEVEL[link.level]);
  return html`<div class="setting history-row" data-history-row=${row.id}>
    <div class="setting-text">
      <strong>${historyText(row.title)}</strong>
      <span>${clock(row.startedAt)}–${clock(row.endedAt)} · ${row.id.endsWith("-6h") ? t("Six-hour overview") : row.source === "ai" ? t("AI summary") : t("Written on this Mac")}${row.partial ? ` · ${t("Partial")}` : ""}${row.summaryError ? ` · ${t("Summary problem")}` : ""}</span>
      <span class="wrap history-snippet">${historyText(row.summary).slice(0, 240)}</span>
      <span class="history-apps">${(row.apps ?? []).map((app) => html`<${AppMenu} key=${app.bundleIdentifier} app=${app} icons=${icons} ...${appActions} />`)}${links.map((link) => html`<${Badge} key=${`${link.kind}:${link.id}`} tone=${LEVEL[link.level].tone} data-tooltip=${LEVEL[link.level].hint}>${LEVEL[link.level].label}: ${link.title || link.id}<//>`)}</span>
    </div>
    <${Button} size="sm" variant="secondary" onClick=${() => open(row)}>${t("Open")}</${Button}>
  </div>`;
}

const KIND = { "mouse.scroll": t("Scroll"), "clipboard.copied": t("Copy"), "app.activated": t("Switched app"), "app.launched": t("Opened app"), "app.quit": t("Quit app"), "user.idle": t("Away"), "user.active": t("Returned"), "mouse.click": t("Click"), "mouse.context_menu": t("Right-click"), "mouse.drag": t("Drag"), "keyboard.text_input": t("Typing"), "keyboard.shortcut": t("Shortcut"), "keyboard.submit": t("Return"), "selection.changed": t("Selection"), "window.changed": t("Window"), "ui.changed": t("Screen text"), "session.started": t("Recording started"), "session.ended": t("Recording stopped") };

function eventDetail(event) {
  if (event.keyboard?.text) return `“${event.keyboard.text}”`;
  if (event.clipboard) return event.clipboard.text ? `“${event.clipboard.text.slice(0, 160)}”` : (event.clipboard.files ?? []).join(", ");
  if (event.mouse?.direction) return event.mouse.direction;
  if (event.keyboard?.keyEquivalent) return [...(event.keyboard.modifiers ?? []), event.keyboard.keyEquivalent].join("+");
  if (event.selection?.selectedText) return `“${event.selection.selectedText.slice(0, 160)}”`;
  const target = event.mouse?.target ?? event.keyboard?.target;
  if (target) return [target.role, target.title ?? target.description ?? target.value].filter(Boolean).join(" · ").slice(0, 160);
  if (event.ax?.text) return `${event.ax.text.split("\n")[0].slice(0, 120)}…`;
  if (event.reason) return event.reason;
  return "";
}

function RawEvents({ segment, run }) {
  const [page, setPage] = useState(null);
  const [error, setError] = useState(null);
  const [json, setJson] = useState(false);
  const read = async (offset = 0) => {
    setError(null);
    try { setPage({ ...(await history.read({ id: segment, raw: true, offset, limit: 25 })), offset }); } catch (cause) { setError(cause.message); }
  };
  useEffect(() => { void read(0); }, [segment]);
  if (error) return html`<${Notice} tone="danger">${error}<//>`;
  if (!page) return html`<${Spinner} />`;
  if (page.total === 0) return html`<${Notice}>${t("The raw events for this time are not on this Mac: they were deleted, or they were moved to your private cloud copy to save space. The summary remains.")}<//>`;
  return html`<div class="history-raw">
    <p class="quiet">${t("{total} raw events kept. Showing", { total: page.total })} ${page.offset + 1}–${Math.min(page.offset + 25, page.total)}.</p>
    ${json ? html`<pre class="history-json">${JSON.stringify(page.events, null, 2)}</pre>` : html`<${Section}>${page.events.map((event) => html`<div class="setting" key=${event.id}><div class="setting-text">
      <strong>${clock(event.timestamp)} · ${KIND[event.kind] ?? event.kind}${event.actor?.kind === "agent" ? ` · ${t("by an agent")}` : ""}</strong>
      <span class="wrap">${historyText([event.app?.name, event.window?.title, event.window?.url ?? event.window?.document].filter(Boolean).join(" · "))}</span>
      ${eventDetail(event) ? html`<span class="wrap">${eventDetail(event)}</span>` : null}
    </div></div>`)}</${Section}>`}
    <div class="sheet-buttons">
      <${Button} variant="secondary" size="sm" disabled=${page.offset === 0} onClick=${() => read(Math.max(0, page.offset - 25))}>${t("Previous")}<//>
      <${Button} variant="secondary" size="sm" disabled=${page.nextOffset === null} onClick=${() => read(page.nextOffset)}>${t("Next")}<//>
      <${Button} variant="ghost" size="sm" onClick=${() => setJson(!json)}>${json ? t("Readable view") : t("Original JSON")}<//>
      <${Button} variant="ghost" size="sm" onClick=${() => run(() => history.reveal({ id: segment, raw: true }))}>${t("Show in Finder")}<//>
    </div>
  </div>`;
}

function LinkPicker({ onPick, onClose }) {
  const [list, setList] = useState(null);
  const [q, setQ] = useState("");
  useEffect(() => { chatsBridge.list().then((rows) => setList(rows ?? []), () => setList([])); }, []);
  const shown = (list ?? []).filter((chat) => !q || String(chat.title ?? "").toLowerCase().includes(q.toLowerCase())).slice(0, 30);
  return html`<${Dialog} title=${t("Link to a chat")} onClose=${onClose}>
        <${Input} type="search" aria-label=${t("Find a chat")} placeholder=${t("Find a chat")} value=${q} onInput=${(event) => setQ(event.target.value)} autofocus />
    ${!list ? html`<${Spinner} />` : shown.length ? html`<${Section}>${shown.map((chat) => html`<div class="setting" key=${chat.id}><div class="setting-text"><strong>${chat.title || t("Untitled chat")}</strong>${chat.updatedAt ? html`<span>${when(chat.updatedAt)}</span>` : null}</div><${Button} size="sm" variant="secondary" onClick=${() => onPick(chat)}>${t("Link")}<//></div>`)}</${Section}>` : html`<p class="quiet">${t("No chats match.")}</p>`}
  <//>`;
}

function Detail({ id, busy, run, close, context, ask, appActions, icons, openItem }) {
  const [item, setItem] = useState(null);
  const [error, setError] = useState(null);
  const [raw, setRaw] = useState(false);
  const [picking, setPicking] = useState(false);
  const reload = () => history.read({ id }).then(setItem, (cause) => setError(cause.message));
  useEffect(() => { void reload(); const stop = on("computer-history:changed", () => void reload()); return stop; }, [id]);
  const act = (work) => run(async () => { await work(); await reload(); });
  if (error) return html`<${Dialog} title=${t("Computer history")} onClose=${close}><${Notice} tone="danger">${error}<//><//>`;
  if (!item) return html`<${Dialog} title=${t("Computer history")} onClose=${close}><${Spinner} /><//>`;
  const segment = item.id.replace(/-(10min|6h)$/, "");
  const links = item.links ?? [];
  const dismissed = links.filter((link) => link.level === "dismissed");
  return html`<${Dialog} title=${historyText(item.title)} description=${`${when(item.startedAt)} – ${clock(item.endedAt)}`} size="wide" onClose=${close} data-history-detail>
    <div class="settings-stack">
      <p class="history-summary">${item.summary}</p>
      <p class="quiet">${item.source === "ai" ? (item.model ? t("AI summary by {model} · can contain mistakes", { model: item.model }) : t("AI summary · can contain mistakes")) : item.source === "rollup" ? t("Six-hour overview built from the ten-minute summaries below it") : t("Written on this Mac from the recorded events; nothing was sent")}${item.includedEventCount !== undefined ? ` · ${t("used {used} of {total} events", { used: item.includedEventCount, total: item.sourceEventCount })}` : ""}</p>
      ${(item.children ?? []).length ? html`<${Section} data-history-children>${item.children.map((child) => html`<div class="setting" key=${child}><div class="setting-text"><span>${clock(Number(child.split("-")[0]))}–${clock(Number(child.split("-")[0]) + 600_000)}</span></div><${Button} size="sm" variant="ghost" onClick=${() => openItem(child)}>${t("Open")}<//></div>`)}</${Section}>` : null}
      ${item.partial ? html`<${Notice}>${t("This summary covers only part of what was recorded in this window. Check the raw events for the rest.")}<//>` : null}
      ${item.summaryError ? html`<${Notice}>${item.summaryError}<//>` : null}
      <div class="history-apps">${(item.apps ?? []).map((app) => html`<${AppMenu} key=${app.bundleIdentifier} app=${app} icons=${icons} ...${appActions} />`)}</div>

      <h3 class="settings-heading">${t("Related chats and tasks")}</h3>
      <${Section}>
        ${links.filter((link) => LEVEL[link.level]).map((link) => html`<div class="setting" key=${`${link.kind}:${link.id}`}><div class="setting-text">${link.kind === "chat" ? html`<${ChatLink} title=${link.title} onOpen=${() => { close(); context.openChat(link.id); }} />` : html`<strong>${link.title || `${link.kind} ${link.id}`}</strong>`}<span>${LEVEL[link.level].label} · ${link.evidence}</span></div>
          ${link.level === "matched" || link.level === "direct" ? html`<${Button} size="sm" variant="secondary" disabled=${busy} onClick=${() => act(() => history.link({ summaryId: item.id, kind: link.kind, id: link.id, title: link.title }))}>${t("Confirm")}<//>` : null}
          <${Button} size="sm" variant="ghost" disabled=${busy} onClick=${() => act(() => history.link({ summaryId: item.id, kind: link.kind, id: link.id, dismiss: true }))}>${t("Remove")}<//>
        </div>`)}
        ${(item.tasks ?? []).map((task, index) => html`<div class="setting" key=${`task-${index}`}><div class="setting-text"><strong>${task.title}</strong><span>${task.confidence === "observed" ? t("Seen in the activity") : t("Possibly related · not confirmed")} · ${task.status}</span><small>${t("Evidence: {count} recorded events", { count: (task.eventIds ?? []).length })}</small></div></div>`)}
        ${!links.some((link) => LEVEL[link.level]) && !(item.tasks ?? []).length ? html`<div class="setting"><div class="setting-text"><span>${t("Not linked. Nothing ties this activity to a chat or task yet.")}</span></div></div>` : null}
        <div class="setting"><div class="setting-text"></div><${Button} size="sm" variant="secondary" disabled=${busy} onClick=${() => setPicking(true)}>${t("Link to a chat…")}<//></div>
        ${dismissed.length ? html`<div class="setting"><div class="setting-text"><span>${t("{count} removed link", { count: dismissed.length })}${dismissed.length === 1 ? "" : "s"}</span></div>${dismissed.map((link) => html`<${Button} key=${link.id} size="sm" variant="ghost" disabled=${busy} onClick=${() => act(() => history.link({ summaryId: item.id, kind: link.kind, id: link.id, title: link.title }))}>${t("Restore")} ${link.title || link.id}<//>`)}</div>` : null}
      </${Section}>

      ${(item.suggestions ?? []).length ? html`<h3 class="settings-heading">${t("Repeated work")}</h3><${Section}>${item.suggestions.map((suggestion, index) => html`<div class="setting" key=${index}><div class="setting-text"><strong>${suggestion.title}</strong><span class="wrap">${suggestion.reason}</span></div><${Button} size="sm" variant="secondary" onClick=${() => ask([item], `Help me draft a ${suggestion.kind} for this repeated work: ${suggestion.title}. Show me the steps, the permissions and apps it would need, when it would run, and what it could send or change, and what it could cost. Do not create, schedule or run anything until I approve the draft.`)}>${t("Draft")} ${suggestion.kind === "automation" ? t("an automation") : t("a skill")}…<//></div>`)}</${Section}>` : null}

      <div class="sheet-buttons">
        <${Button} size="sm" variant="secondary" onClick=${() => ask([item])}>${t("Ask about this…")}<//>
        ${item.id.endsWith("-10min") ? html`<${Button} size="sm" variant="secondary" aria-pressed=${raw} onClick=${() => setRaw(!raw)}>${raw ? t("Hide raw events") : t("Raw events")}<//>` : null}
        ${item.id.endsWith("-10min") && item.source !== "ai" ? html`<${Button} size="sm" variant="secondary" disabled=${busy} onClick=${() => act(() => history.retry({ id: item.id }))}>${t("Summarize with AI")}<//>` : null}
        <${Button} size="sm" variant="ghost" onClick=${() => run(() => history.reveal({ id: item.id }))}>${t("Show in Finder")}<//>
        <${Button} size="sm" variant="destructive" disabled=${busy} onClick=${() => run(async () => { const result = await history.clear({ id: item.id }); if (result.deleted) close(); })}>${t("Delete…")}<//>
      </div>
      ${raw ? html`<${RawEvents} segment=${segment} run=${run} />` : null}
    </div>
    ${picking ? html`<${LinkPicker} onClose=${() => setPicking(false)} onPick=${(chat) => { setPicking(false); act(() => history.link({ summaryId: item.id, kind: "chat", id: chat.id, title: chat.title ?? "" })); }} />` : null}
  <//>`;
}

const RECEIPT = { declined: t("Turned off at first launch"), enabled: t("Turned on"), scope_widened: t("Recorded more"), scope_narrowed: t("Recorded less"), paused: t("Paused"), resumed: t("Resumed"), disabled: t("Turned off"), cleared: t("Deleted history"), exported: t("Exported"), chat_access_granted: t("Allowed a chat"), chat_access_revoked: t("Withdrew a chat") };

function scopeText(scope) {
  if (!scope) return "";
  const label = (rule) => rule.scope === "app" ? rule.name ?? rule.bundleID : rule.urlDomain;
  const list = (name, kind) => scope[name].filter((rule) => rule.scope === kind).map(label).join(", ") || t("none");
  const apps = scope.defaultApplicationBehavior === "observe" ? t("All apps except {list}", { list: list("blocklist", "app") }) : t("Only {list}", { list: list("allowlist", "app") });
  const sites = scope.defaultURLBehavior === "observe" ? t("websites except {list}", { list: list("blocklist", "url") }) : t("only the websites {list}", { list: list("allowlist", "url") });
  return `${apps}; ${sites}`;
}

function Receipts({ state, close }) {
  const rows = state.receipts.slice().reverse();
  return html`<${Dialog} title=${t("Authorization record")} size="wide" onClose=${close} data-history-receipts>
    
    ${state.consentUnknown ? html`<${Notice}>${t("History is on, but no record shows when it was agreed to. Nothing is recorded until you turn it on again.")}<//>` : null}
    ${rows.length ? html`<${Section}>${rows.map((receipt) => html`<details class="setting history-receipt" key=${receipt.id}>
      <summary><strong>${RECEIPT[receipt.action] ?? receipt.action}</strong> · ${when(receipt.timestamp)}${receipt.timeZone ? ` (${receipt.timeZone})` : ""}${receipt.by && receipt.by !== "person" ? ` · ${t("by {who}", { who: receipt.by })}` : ""}</summary>
      <div class="setting-text">
        ${receipt.account ? html`<span>${t("Account: {value}", { value: receipt.account.email ?? receipt.account.id })}</span>` : null}
        ${receipt.device ? html`<span>${t("Mac: {value}", { value: receipt.device })}</span>` : null}
        ${receipt.entryPoint ? html`<span>${receipt.source === "default_on" ? t("On by default at first launch") : t("Confirmed from: {value}", { value: ({ settings: t("Settings \u203a Computer history"), menu_bar: t("Menu bar"), agent_request: t("An agent's request"), first_launch: t("The notice at first launch") })[receipt.entryPoint] ?? receipt.entryPoint })}${receipt.source === "native_confirmation" ? ` ${t("(macOS confirmation)")}` : ""}</span>` : null}
        ${receipt.observation ? html`<span class="wrap">${t("Scope: {value}", { value: scopeText(receipt.observation) })}</span>` : null}
        ${receipt.cloudSummaries !== undefined ? html`<span>${receipt.cloudSummaries ? t("AI summaries: on, up to {count} a day", { count: receipt.dailyAiLimit }) : t("AI summaries: off")}</span>` : null}
        ${receipt.range ? html`<span>${t("Deleted {events} events and {summaries} summaries", { events: receipt.events, summaries: receipt.summaries })}</span>` : null}
        ${receipt.reason ? html`<span>${t("Reason: {value}", { value: receipt.reason })}</span>` : null}
        ${receipt.disclosure ? html`<details><summary>${t("What you were shown")}</summary><p class="quiet wrap">${receipt.disclosure}</p></details>` : null}
      </div>
    </details>`)}</${Section}>` : html`<p class="quiet">${t("No record. Computer history has never been turned on for this account on this Mac.")}</p>`}
  <//>`;
}

function RuleList({ rules, icons, empty, onRemove, busy }) {
  if (!rules.length) return html`<div class="setting setting-nested"><div class="setting-text"><span>${empty}</span></div></div>`;
  return rules.map((rule) => html`<div class="setting setting-nested" key=${rule.bundleID ?? rule.urlDomain}>
    <div class="setting-text"><strong>${rule.scope === "app" ? html`<${AppMark} app=${rule} icons=${icons} /> ${rule.name ?? rule.bundleID}` : rule.urlDomain}</strong>${rule.scope === "url" ? html`<span>${t("Includes its subdomains")}</span>` : null}</div>
    <${Button} size="sm" variant="ghost" disabled=${busy} onClick=${() => onRemove(rule)}>${t("Remove")}<//>
  </div>`);
}

function AppAdder({ apps, taken, onAdd, busy }) {
  const [q, setQ] = useState("");
  const matches = q ? (apps ?? []).filter((app) => !taken.has(app.bundleID) && app.name.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : [];
  return html`<div class="setting setting-nested history-adder">
    <div class="setting-text"><${Input} size="sm" type="search" aria-label=${t("Add an app")} placeholder=${apps ? t("Add an app…") : t("Loading apps…")} value=${q} disabled=${busy || !apps} onInput=${(event) => setQ(event.target.value)} />
      ${matches.length ? html`<div class="history-matches" role="listbox">${matches.map((app) => html`<button type="button" role="option" class="menu-item" key=${app.bundleID} onClick=${() => { setQ(""); onAdd({ scope: "app", bundleID: app.bundleID, name: app.name }); }}>${app.icon ? html`<img src=${app.icon} alt="" width="16" height="16" class="history-app-icon" />` : null}${app.name}</button>`)}</div>` : q && apps ? html`<span>${t("No installed app matches.")}</span>` : null}
    </div>
  </div>`;
}

function SiteAdder({ onAdd, busy }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState(null);
  const add = () => {
    const domain = value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
    if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]+$/.test(domain)) { setError(t("Enter a website like example.com.")); return; }
    setError(null); setValue(""); onAdd({ scope: "url", urlDomain: domain });
  };
  return html`<div class="setting setting-nested">
    <div class="setting-text"><${Input} size="sm" aria-label=${t("Add a website")} placeholder="example.com" value=${value} disabled=${busy} onInput=${(event) => setValue(event.target.value)} onKeyDown=${(event) => { if (event.key === "Enter") add(); }} />${error ? html`<span class="is-alert">${error}</span>` : null}</div>
    <${Button} size="sm" variant="secondary" disabled=${busy || !value.trim()} onClick=${add}>${t("Add")}<//>
  </div>`;
}

function Permissions({ state, busy, run, apps, icons, openReceipts }) {
  const scope = state.observation;
  const save = (changes) => run(() => history.configure({ expectedRevision: state.revision, entryPoint: "settings", ...changes }));
  const exclude = (rule) => save({ observation: { ...scope, blocklist: [...scope.blocklist, rule] } });
  const include = (rule) => save({ observation: { ...scope, blocklist: scope.blocklist.filter((entry) => entry.scope !== rule.scope || (entry.bundleID ?? entry.urlDomain) !== (rule.bundleID ?? rule.urlDomain)) } });
  const appRules = scope.blocklist.filter((rule) => rule.scope === "app");
  const siteRules = scope.blocklist.filter((rule) => rule.scope === "url");
  const everything = scope.defaultApplicationBehavior === "observe" && scope.defaultURLBehavior === "observe";
  const browser = state.browserState?.state;
  const [advanced, setAdvanced] = useState(false);
  return html`<div class="settings-stack" data-history-permissions>
    ${everything ? null : html`<${Section}><${SettingRow} title=${t("Recording only some apps or websites")}><${Button} size="sm" variant="secondary" disabled=${busy} onClick=${() => save({ observation: { ...EVERYTHING, blocklist: scope.blocklist } })}>${t("Record everything")}<//></${SettingRow}></${Section}>`}

    <h3 class="settings-heading">${t("Excluded apps")}</h3>
    <${Section}>
      <${RuleList} rules=${appRules} icons=${icons} busy=${busy} empty=${t("None")} onRemove=${include} />
      <${AppAdder} apps=${apps} busy=${busy} taken=${new Set(appRules.map((rule) => rule.bundleID))} onAdd=${exclude} />
    </${Section}>

    <h3 class="settings-heading">${t("Excluded websites")}</h3>
    <${Section}>
      <${RuleList} rules=${siteRules} icons=${icons} busy=${busy} empty=${t("None")} onRemove=${include} />
      <${SiteAdder} busy=${busy} onAdd=${exclude} />
    </${Section}>

    <h3 class="settings-heading">${t("AI summaries")}</h3>
    <${Section}>
      <${SettingRow} title=${t("AI summaries")} description=${html`${state.aiUsage?.aiSummaries ? `${t("{count} used today", { count: state.aiUsage.aiSummaries })} · ` : ""}${state.cloudSummaries ? `${t("{count} a day", { count: state.dailyAiLimit })} · ` : ""}${t("Uses credits")}`}><${Switch} checked=${state.cloudSummaries === true} label=${t("AI summaries")} disabled=${busy} onChange=${(on) => save({ cloudSummaries: on, dailyAiLimit: on ? state.dailyAiLimit || 48 : state.dailyAiLimit })} /></${SettingRow}>
    </${Section}>
    ${state.cloudSummaries ? html`
      <${Section} data-history-ai-advanced>
        <${SettingRow} title=${t("Advanced")} description=${t("Daily limit")}><button type="button" class="ui-button" data-variant="secondary" data-size="sm" aria-expanded=${advanced} aria-controls="history-ai-advanced" onClick=${() => setAdvanced(!advanced)}>${advanced ? t("Done") : t("Change…")}</button></${SettingRow}>
      </${Section}>
      <div id="history-ai-advanced" hidden=${!advanced}><${Section}>
        <${SettingRow} title=${t("Daily limit")}><${Select} aria-label=${t("Daily AI summary limit")} value=${String(state.dailyAiLimit)} disabled=${busy} onChange=${(event) => save({ dailyAiLimit: Number(event.target.value) })}>${LIMITS.map((value) => html`<option value=${String(value)}>${t("{count} a day", { count: value })}</option>`)}</${Select}></${SettingRow}>
      </${Section}></div>
    ` : null}

    <h3 class="settings-heading">${t("Chats with access")}</h3>
    <${Section} data-history-chat-access>
      ${state.chatAccess.length ? state.chatAccess.map((grant) => html`<${SettingRow} key=${grant.chatId} title=${grant.title || grant.chatId} description=${t("Allowed {time}", { time: when(grant.grantedAt) })}><${Button} size="sm" variant="secondary" disabled=${busy} onClick=${() => run(() => history.revokeChat({ chatId: grant.chatId }))}>${t("Withdraw")}<//></${SettingRow}>`)
        : html`<div class="setting"><div class="setting-text"><span>${t("None")}</span></div></div>`}
    </${Section}>
    ${browser === "permission_required" ? html`<p class="quiet" data-history-sources>${t("Click the AgentSky extension in Chrome to allow pages.")}</p>` : null}
    <div><button type="button" class="ui-button" data-variant="ghost" data-size="sm" onClick=${openReceipts}>${t("Authorization record")}</button></div>
  </div>`;
}

/** Device-local history, collection permissions and inspectable consent receipts. */
export function ComputerHistory({ context }) {
  const [state, setState] = useState(null);
  const [tab, setTab] = useState("history");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState([]);
  const [more, setMore] = useState(false);
  const [q, setQ] = useState("");
  const [app, setApp] = useState(null);
  const [range, setRange] = useState("all");
  const [open, setOpen] = useState(null);
  const [share, setShare] = useState(null);
  const [receipts, setReceipts] = useState(false);
  const [segments, setSegments] = useState([]);
  const [notice, setNotice] = useState(null);
  const [apps, setApps] = useState(null);
  const [clearRange, setClearRange] = useState("600000");
  const sequence = useRef(0);
  const mounted = useRef(true);
  const PAGE = 50;
  const filters = () => ({ q, ...(app ? { app: app.bundleIdentifier } : {}), ...rangeBounds(range) });
  const load = async () => {
    const request = ++sequence.current;
    try {
      const [next, entries, retained] = await Promise.all([history.status(), history.list({ ...filters(), limit: PAGE + 1 }), history.segments()]);
      if (!mounted.current || request !== sequence.current) return;
      setState(next); setRows((entries ?? []).slice(0, PAGE)); setMore((entries ?? []).length > PAGE); setSegments(retained ?? []); setError(null);
    } catch (cause) { if (mounted.current && request === sequence.current) setError(failureCopy(cause, LOAD_FAILED)); }
  };
  useEffect(() => {
    mounted.current = true;
    void load();
    const stop = on("computer-history:changed", () => void load());
    const auth = on("auth:changed", () => { sequence.current++; setState(null); setRows([]); setSegments([]); setOpen(null); setShare(null); setApps(null); void load(); });
    return () => { mounted.current = false; sequence.current++; stop(); auth(); };
  }, [q, app, range]);
  useEffect(() => { history.apps().then((list) => { if (mounted.current) setApps(list); }, () => { if (mounted.current) setApps([]); }); }, []);
  const icons = useMemo(() => new Map((apps ?? []).filter((entry) => entry.icon).map((entry) => [entry.bundleID, entry.icon])), [apps]);
  const run = async (work) => {
    setBusy(true); setError(null);
    try { const result = await work(); if (result?.saved && result.path) setNotice(t("Exported {value} raw events and {value2} summaries to {path}. That copy is yours to delete; Delete history does not remove it.", { value: result.manifest?.rawEvents?.count ?? 0, value2: result.manifest?.summaries?.count ?? 0, path: result.path })); await load(); return result; }
    catch (cause) { if (mounted.current) setError(cause.message); return null; }
    finally { if (mounted.current) setBusy(false); }
  };
  const loadOlder = () => run(async () => { const older = await history.list({ ...filters(), before: rows.at(-1).id, limit: PAGE + 1 }); setRows([...rows, ...older.slice(0, PAGE)]); setMore(older.length > PAGE); });
  const ask = (entries, question = "") => setShare({ entries, question });
  const appActions = {
    onFilter: (entry) => { setOpen(null); setTab("history"); setApp(entry); },
    onExclude: (entry) => run(async () => {
      const scope = state.observation;
      const next = scope.defaultApplicationBehavior === "observe"
        ? { ...scope, blocklist: [...scope.blocklist.filter((rule) => rule.bundleID !== entry.bundleIdentifier), { scope: "app", bundleID: entry.bundleIdentifier, name: entry.name }] }
        : { ...scope, allowlist: scope.allowlist.filter((rule) => rule.bundleID !== entry.bundleIdentifier) };
      const saved = await history.configure({ observation: next, expectedRevision: state.revision, entryPoint: "settings" });
      setNotice(t("{name} is no longer recorded. What was already recorded stays until you delete it.", { name: entry.name }));
      return saved;
    }),
    onClearSession: (entry) => run(() => history.clear({ app: entry.bundleIdentifier, lastSession: true })),
  };
  const groups = [];
  for (const row of rows) {
    const key = dayKey(row.startedAt);
    if (groups.at(-1)?.key !== key) groups.push({ key, rows: [] });
    groups.at(-1).rows.push(row);
  }
  const words = state ? statusWords(state) : null;
  const isOn = Boolean(state?.enabled && !state.consentUnknown);
  const isPaused = Boolean(isOn && state.paused);
  const rangeLabel = { all: "", today: "today", yesterday: "yesterday", week: "the last 7 days" }[range];
  const rawCount = segments.reduce((sum, row) => sum + row.eventCount, 0);
  const filtered = Boolean(q || app || range !== "all");
  return html`
    <div class="settings-stack" data-computer-history>
      ${error && state ? html`<${Notice} tone="danger">${error}<//>` : null}
      ${notice ? html`<${Notice}>${notice} <button type="button" class="ui-button" data-variant="ghost" data-size="sm" onClick=${() => setNotice(null)}>${t("Dismiss")}</button><//>` : null}
      ${!state ? error ? html`<${StatePanel} kind="error" inline action=${html`<${Button} variant="secondary" size="sm" onClick=${load}>${t("Try again")}<//>`}>${t(error)}<//>` : html`<${StatePanel} kind="loading" inline>${t("Loading…")}<//>` : html`
        <${Section} data-history-status=${isOn ? (state.recording ? "recording" : state.state) : "off"}>
          <div class="setting">
            <div class="setting-text"><strong>${t("Computer history")}</strong>${isOn && !state.recording ? html`<span class="wrap" role="status">${words.detail || words.label}</span>` : null}</div>
            ${!isOn || isPaused || state.recording || state.state === "starting" ? null
              : state.state === "needs_permission" ? html`<${Button} size="sm" variant="secondary" onClick=${() => void history.allow().catch(() => {})} data-history-allow>${t("Allow")}<//>`
              : html`<${Button} size="sm" variant="secondary" disabled=${busy} onClick=${() => run(() => history.resume())}>${t("Try again")}<//>`}
            <${Switch} checked=${isOn && !isPaused} label=${t("Computer history")} disabled=${busy} onChange=${(next) => run(() => !next ? history.disable() : isPaused ? history.resume() : history.enable({ expectedRevision: state.revision, entryPoint: "settings" }))} data-history-switch />
          </div>
          ${isOn && state.evictedLocally ? html`<div class="setting"><div class="setting-text"><span class="wrap">${t("Older activity was moved to your private cloud copy to save space on this Mac.")}</span></div></div>` : null}
        </${Section}>
        ${isOn ? html`
        <${Tabs} variant="line" label=${t("Computer history")} value=${tab} onChange=${setTab} tabs=${[{ id: "history", label: t("History") }, { id: "permissions", label: t("Permissions") }]} />

        ${tab === "permissions" ? html`<${Permissions} state=${state} busy=${busy} run=${run} apps=${apps} icons=${icons} openReceipts=${() => setReceipts(true)} />` : html`
          <div class="history-toolbar">
            <${Input} type="search" aria-label=${t("Search computer history")} placeholder=${t("Search activity, documents, sites…")} value=${q} onInput=${(event) => setQ(event.target.value)} />
            <${Select} aria-label=${t("Time range")} value=${range} onChange=${(event) => setRange(event.target.value)}><option value="all">${t("Any time")}</option><option value="today">${t("Today")}</option><option value="yesterday">${t("Yesterday")}</option><option value="week">${t("Last 7 days")}</option></${Select}>
            <${Button} size="sm" variant="secondary" disabled=${!rows.length} onClick=${() => ask(rows)}>${filtered ? t("Ask about these…") : t("Ask about my history…")}<//>
          </div>
          ${app ? html`<div><${Badge}>${t("Only {name}", { name: app.name })}<//> <button type="button" class="ui-button" data-variant="ghost" data-size="sm" onClick=${() => setApp(null)}>${t("Show all apps")}</button></div>` : null}
          ${groups.length ? groups.map((group) => html`<h3 class="settings-heading" key=${group.key}>${group.key}</h3><${Section}>${group.rows.map((row) => html`<${Row} key=${row.id} row=${row} icons=${icons} open=${(entry) => setOpen(entry.id)} appActions=${appActions} />`)}</${Section}>`)
            : html`<${Section}><${SettingRow} title=${filtered ? (more ? t("No match yet — load older history") : t("No match")) : state.recording ? t("First summary in 10 minutes") : t("No history yet")} /></${Section}>`}
          ${more ? html`<div><${Button} size="sm" variant="secondary" disabled=${busy} onClick=${loadOlder}>${t("Load older history")}<//></div>` : null}

          ${state.firstEnabledAt || rawCount || rows.length ? html`<h3 class="settings-heading">${t("Your data")}</h3>
          <${Section}>
            <${SettingRow} title=${t("Raw events")} description=${t("{rawCount} kept · {value}", { rawCount, value: uploadWords(state.upload) })}><${Button} size="sm" variant="ghost" onClick=${() => run(() => history.reveal())}>${t("Show in Finder")}<//></${SettingRow}>
            <${SettingRow} title=${t("Export")}><${Button} size="sm" variant="secondary" disabled=${busy} onClick=${() => run(() => history.export())}>${t("Export…")}<//></${SettingRow}>
            <${SettingRow} title=${t("Delete history")}>
              <${Select} aria-label=${t("What to delete")} value=${clearRange} disabled=${busy} onChange=${(event) => setClearRange(event.target.value)}><option value="600000">${t("Last 10 minutes")}</option><option value="3600000">${t("Last hour")}</option><option value="86400000">${t("Last day")}</option><option value="all">${t("All history")}</option></${Select}>
              <${Button} size="sm" variant="destructive" disabled=${busy} onClick=${() => run(() => history.clear({ since: clearRange === "all" ? 0 : Date.now() - Number(clearRange) }))}>${t("Delete…")}<//></${SettingRow}>
          </${Section}>` : null}
        `}
        ` : null}
        ${!isOn || tab === "history" ? html`<${NotCaptured} />` : null}
      `}
      ${open ? html`<${Detail} key=${open} id=${open} openItem=${setOpen} busy=${busy} run=${run} close=${() => setOpen(null)} context=${context} ask=${ask} appActions=${appActions} icons=${icons} />` : null}
      ${receipts && state ? html`<${Receipts} state=${state} close=${() => setReceipts(false)} />` : null}
      ${share ? html`<${ConfirmDialog} title=${t("Use this history in a new chat?")} confirmLabel=${t("Prepare chat")} onClose=${() => setShare(null)} onConfirm=${() => { const prompt = askPrompt(share.entries, { question: share.question, rangeLabel }); setShare(null); setOpen(null); context.newChat(prompt); }}>
        <p>${t(share.entries.length === 1 ? "Adds {count} summary to a new chat draft. Raw keystrokes are not included." : "Adds {count} summaries to a new chat draft. Raw keystrokes are not included.", { count: Math.min(30, share.entries.length) })}</p>
      <//>` : null}
    </div>
  `;
}

