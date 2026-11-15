import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { CloudGate } from "./cloud-state.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { RowMenu } from "./library-parts.mjs";
import { RoutineExtras } from "./settings-routine-extras.mjs";
import { BackButton, FormErrorSummary, StatePanel, Section, Select, SettingRow, SkeletonRows } from "./parts.mjs";
import { LANGUAGE, LOCALE, t } from "./i18n.mjs";
import { AGENT_DETAILS_COPY, deviceTimeZone, routineRunLine, routineScheduleErrors, runsAgent } from "./web-agent-details.mjs";
import { openPage } from "./pages.mjs";
import { OFF, chatOptions, newDeliveryLabel } from "./settings-routine-model.mjs";
import { budgetCents, budgetDollars, canEditPrompt, cadenceLabel, nextRunLabel, routinePrompt, scheduleExpression, scheduleForm } from "./settings-schedule.mjs";

const FREQUENCIES = [["manual", t("Manual")], ["hourly", t("Hourly")], ["daily", t("Daily")], ["weekdays", t("Weekdays")], ["weekly", t("Weekly")], ["custom", t("Custom")]];
const WEEKDAYS = [t("Sunday"), t("Monday"), t("Tuesday"), t("Wednesday"), t("Thursday"), t("Friday"), t("Saturday")];
const WEEKDAY_FIELD = LANGUAGE === "en" ? "On" : t("Day of the week");
const SCHEDULE_FIELDS = { minute: "routine-minute", expression: "routine-expression", timezone: "routine-timezone", budget: "routine-budget" };
const SCHEDULE_LABELS = { minute: "Minute past the hour", expression: "Cron expression", timezone: "Timezone", budget: "Run budget (USD)" };

function when(value) {
  try { return new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); } catch { return value; }
}

function savedTargetLabel(routine, agentNames) {
  if (routine.target?.type === "session") return t("Original chat");
  return t("{agent} · new conversation", { agent: agentNames?.[routine.target?.agent] ?? t("Its agent") });
}

function blank() {
  return { name: "", prompt: "", description: "", budget: "", timezone: deviceTimeZone(), ...scheduleForm("0 9 * * *"), frequency: "daily", targetKind: "new", chatId: "", agentId: "", deliverTo: OFF };
}

function formOf(routine) {
  const form = scheduleForm(routine.schedule?.expression ?? "0 9 * * *");
  return {
    name: routine.name,
    prompt: routinePrompt(routine),
    description: routine.description ?? "",
    budget: budgetDollars(routine.budget?.max_list_cost?.amount),
    timezone: routine.schedule?.timezone ?? deviceTimeZone(),
    ...form,
    frequency: routine.schedule ? form.frequency : "manual",
    targetKind: "saved",
    chatId: "",
  };
}

const RUN_REFRESH_MS = 15_000;

function Runs({ runs, error, busy, onMore, onOpen, onRetry }) {
  return html`
    <h3 class="settings-heading">${t("Previous runs")}</h3>
    ${error ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${onRetry}>${t("Try again")}</button>`}>${error}</${StatePanel}>` : null}
    ${!runs && !error ? html`<${SkeletonRows} rows=${2} label=${t("Loading previous runs…")} />` : null}
    ${runs?.items.length === 0 ? html`<p class="quiet">${t("No previous runs")}</p>` : null}
    ${runs?.items.length ? html`
      <${Section} data-routine-runs>
        ${runs.items.map((run) => html`
          <div class="setting" key=${run.id} data-run=${run.id} data-run-status=${run.status ?? "started"}>
            <div class="setting-text"><strong>${when(run.created_at)}</strong>${(() => { const line = routineRunLine(run, when, t); return html`<span class=${line.failed ? "is-alert wrap" : "wrap"}>${line.text}</span>`; })()}</div>
            ${run.session_id ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => onOpen(run.session_id)}>${t("Open Conversation")}</button>` : null}
          </div>
        `)}
      </${Section}>
    ` : null}
    ${runs?.hasMore ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${onMore}>${t("Load More Runs")}</button>` : null}
  `;
}

function Editor({ id, chats, agentNames, openChat, onBack, onCreated, justCreated = false, creationError = null, defaultAgentId = null }) {
  const isNew = id === "new";
  const [routine, setRoutine] = useState(null);
  const [form, setForm] = useState(isNew ? () => ({ ...blank(), ...(defaultAgentId ? { agentId: defaultAgentId } : {}) }) : null);
  const [dirty, setDirty] = useState(isNew);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(creationError);
  const [notice, setNotice] = useState(justCreated && !creationError ? t("Automation created. Run it now to see it work.") : null);
  const [runs, setRuns] = useState(null);
  const [runsError, setRunsError] = useState(null);
  const [connections, setConnections] = useState([]);
  const [savedAgents, setSavedAgents] = useState(null);
  const [agentsError, setAgentsError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState([]);
  const [attempt, setAttempt] = useState(0);
  const loadAgents = useCallback(() => {
    setAgentsError(null);
    return bridge.agents.list().then(setSavedAgents, (cause) => setAgentsError(cause.message));
  }, []);

  const targetNames = { ...agentNames, ...Object.fromEntries((savedAgents ?? []).map((agent) => [agent.id, agent.name])) };
  const accept = (value) => { setRoutine(value); setForm(formOf(value)); setDirty(false); setFieldErrors([]); };
  const loadRuns = useCallback(() => {
    setRunsError(null);
    return bridge.routines.runs({ id }).then(
      (next) => setRuns((previous) => ({ ...next, items: [...(previous?.items ?? []).filter((run) => !next.items.some((other) => other.id === run.id)), ...next.items] })),
      (cause) => setRunsError(cause.message),
    );
  }, [id]);
  useEffect(() => { if (form?.targetKind === "new") void loadAgents(); }, [form?.targetKind, loadAgents]);

  useEffect(() => {
    if (isNew) {
      bridge.settings.channels().then(
        (list) => setConnections(list.filter((c) => !["API", "WEB", "LOOPBACK"].includes(String(c.platform).toUpperCase())).map((c) => ({ id: c.id, platform: String(c.platform).toUpperCase(), label: c.label }))),
        () => setConnections([]),
      );
      return;
    }
    bridge.routines.get({ id }).then(accept, (cause) => setError(cause.message));
    void loadRuns();
  }, [id, isNew, loadRuns, loadAgents]);

  const edit = (change) => { setForm((current) => ({ ...current, ...change })); setDirty(true); setNotice(null); };
  const editField = (field, change) => { edit(change); setFieldErrors((errors) => errors.filter((error) => error.field !== field)); };
  const fieldError = (field) => fieldErrors.find((error) => error.field === field) ?? null;
  const invalidProps = (field) => ({ id: field, "aria-invalid": fieldError(field) ? "true" : undefined, "aria-describedby": fieldError(field) ? `${field}-error` : undefined });
  const fieldErrorLine = (field) => (fieldError(field) ? html`<${StatePanel} kind="error" inline id=${`${field}-error`}>${fieldError(field).message}</${StatePanel}>` : null);
  const archived = Boolean(routine?.archived_at);
  const promptEditable = isNew || (routine && canEditPrompt(routine));
  const disabled = busy || archived || !form;

  const save = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const schedule = form.frequency === "manual" ? null : { expression: scheduleExpression(form), timezone: form.timezone };
      const fields = {};
      const name = form.name.trim() || form.prompt.trim().split("\n")[0].replace(/^#+\s*/, "").slice(0, 80);
      if (isNew || name !== routine.name) fields.name = name;
      if (isNew ? form.description : form.description !== (routine.description ?? "")) fields.description = form.description || null;
      if (isNew || form.budget !== budgetDollars(routine.budget?.max_list_cost?.amount)) fields.budgetCents = budgetCents(form.budget);
      if (isNew || schedule?.expression !== routine.schedule?.expression || schedule?.timezone !== routine.schedule?.timezone) fields.schedule = schedule;
      if (promptEditable && (isNew || form.prompt !== routinePrompt(routine))) fields.prompt = form.prompt;
      const target = form.targetKind === "saved" ? null : { kind: form.targetKind, ...(form.chatId ? { chatId: form.chatId } : {}), ...(form.targetKind === "new" && form.agentId ? { agentId: form.agentId } : {}) };
      const saved = await bridge.routines.save({ id: isNew ? null : id, fields, target });
      let deliveryError = null;
      if (isNew && form.deliverTo !== OFF) {
        try {
          await bridge.routines.setting({ id: saved.id, which: "deliver-to", method: "PUT", body: { connection_id: form.deliverTo } });
        } catch {
          deliveryError = t("Automation created, but its result destination could not be saved. Choose the chat again under Send results to below.");
        }
      }
      if (isNew) onCreated(saved.id, deliveryError, saved);
      else { accept(saved); setNotice(t("Saved")); }
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  };

  const [runInput, setRunInput] = useState("");

  const act = async (verb) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const input = verb === "run" ? runInput.trim() : "";
      const result = await bridge.routines.action({ id, verb, ...(input ? { input } : {}) });
      if (verb === "run") setRunInput("");
      if (result.cancelled) return;
      if (verb === "run") {
        setRuns((previous) => ({ items: [result.run, ...(previous?.items ?? [])], cursor: previous?.cursor ?? null, hasMore: previous?.hasMore ?? false }));
        if (result.run.error) setError(result.run.error.message);
        else setNotice(t("Run started"));
        await bridge.routines.get({ id }).then((value) => { setRoutine(value); if (!dirty) setForm(formOf(value)); }, () => {});
      } else if (verb === "archive" || verb === "delete") {
        onBack();
      } else {
        setRoutine(result.routine);
        if (!dirty) accept(result.routine);
      }
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    const errors = routineScheduleErrors(form).map((error) => ({ field: SCHEDULE_FIELDS[error.field], label: t(SCHEDULE_LABELS[error.field]), message: t(error.message) }));
    try { budgetCents(form.budget); } catch (cause) { errors.push({ field: SCHEDULE_FIELDS.budget, label: t(SCHEDULE_LABELS.budget), message: cause.message }); }
    setFieldErrors(errors);
    if (errors.length > 0) { setAttempt((value) => value + 1); return; }
    void save();
  };

  const runInFlight = runs?.items.some((run) => run.status === "running") ?? false;
  useEffect(() => {
    if (!runInFlight || isNew) return undefined;
    const timer = setInterval(() => { void loadRuns(); }, RUN_REFRESH_MS);
    return () => clearInterval(timer);
  }, [runInFlight, isNew, loadRuns]);

  const openRun = (sessionId) => {
    const chat = chats?.find((entry) => entry.sessionId === sessionId);
    if (chat) openChat(chat.id);
    else void bridge.routines.openRun({ sessionId });
  };

  const needsChat = form && form.targetKind === "chat";
  const invalid = !form || (form.targetKind === "new" && !form.agentId && !form.chatId) || (promptEditable && !form.prompt.trim()) || (needsChat && !form.chatId);

  return html`
    <div class="settings-stack" data-routine-editor>
      <div class="settings-row">
        <${BackButton} label=${t("All Automations")} onClick=${onBack} />
        <span class="toolbar-space"></span>
        ${routine && archived ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-routine-remove disabled=${busy} onClick=${() => act("delete")}>${t("Delete permanently…")}</button>` : null}
        ${routine && !archived ? html`
          <input class="settings-input" type="text" maxlength="50000" aria-label=${t("Input for this run (optional)")} placeholder=${t("Input for this run (optional)")} value=${runInput} disabled=${busy || dirty} onInput=${(event) => setRunInput(event.target.value)} />
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || dirty} onClick=${() => act("run")}>${t("Run Now")}</button>
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || (dirty && routine.status === "paused")} onClick=${() => act(routine.status === "paused" ? "unpause" : "pause")}>${routine.status === "paused" ? t("Resume") : t("Pause")}</button>
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || dirty} onClick=${() => act("archive")}>${t("Delete…")}</button>
        ` : null}
      </div>
      ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
      ${notice ? html`<p class="quiet" role="status">${notice}</p>` : null}
      ${routine ? html`<p class="quiet" data-routine-state>${nextRunLabel(routine)}</p>` : null}
      ${!form && !error ? html`<${SkeletonRows} rows=${3} label=${t("Loading")} />` : null}
      ${form ? html`
        <${FormErrorSummary} errors=${fieldErrors} attempt=${attempt} />
        <label class="field"><span>${t("Automation name")}</span><input type="text" aria-label=${t("Automation name")} value=${form.name} disabled=${disabled} placeholder=${isNew ? t("New automation") : ""} onInput=${(event) => edit({ name: event.target.value })} /></label>
        <label class="field"><span>${t("Instructions")}</span><textarea rows="4" aria-label=${t("Instructions")} value=${form.prompt} disabled=${disabled || !promptEditable} onInput=${(event) => edit({ prompt: event.target.value })}></textarea></label>
        <h3 class="settings-heading">${t("Details")}</h3>
        <${Section}>
          <${SettingRow} title=${t("Runs in")}>
            <${Select} aria-label=${t("Runs in")} value=${form.targetKind} disabled=${disabled} onChange=${(event) => edit({ targetKind: event.target.value })}>
              ${routine ? html`<option value="saved">${savedTargetLabel(routine, targetNames)}</option>` : null}
              <option value="new">${t("A new chat")}</option>
              <option value="chat">${t("An existing chat")}</option>
            </${Select}>
          </${SettingRow}>
          ${form.targetKind === "new" ? html`
            <${SettingRow} title=${t("Agent")}>
              <${Select} aria-label=${t("Agent")} value=${form.agentId ? `agent:${form.agentId}` : form.chatId ? `chat:${form.chatId}` : ""} disabled=${disabled} onChange=${(event) => {
                const value = event.target.value;
                edit({ agentId: value.startsWith("agent:") ? value.slice(6) : "", chatId: value.startsWith("chat:") ? value.slice(5) : "" });
              }}>
                <option value="">${t("Choose an agent")}</option>
                ${savedAgents?.length ? html`<optgroup label=${t("Saved agents")}>${savedAgents.map((agent) => html`<option key=${agent.id} value=${`agent:${agent.id}`}>${agent.name}</option>`)}</optgroup>` : null}
                ${chats?.length ? html`<optgroup label=${t("From your chats")}>${chats.map((chat) => html`<option key=${chat.id} value=${`chat:${chat.id}`}>${chat.title}</option>`)}</optgroup>` : null}
              </${Select}>
            </${SettingRow}>
            ${agentsError ? html`<div class="setting"><div class="setting-text"><span class="wrap is-alert" role="alert">${t("Your saved agents could not be loaded.")} ${agentsError} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${loadAgents}>${t("Try again")}</button></span></div></div>`
              : savedAgents === null ? html`<div class="setting"><span class="quiet"><${Spinner} /> ${t("Loading saved agents…")}</span></div>`
              : savedAgents.length === 0 ? html`<div class="setting"><div class="setting-text"><span class="wrap">${t("No saved agents yet.")} <button type="button" class="link" onClick=${() => openPage("market", { create: true })}>${t("Add an agent")}</button>${t(", or choose one from a chat.")}</span></div></div>` : null}
          ` : null}
          ${needsChat ? html`
            <${SettingRow} title=${t("Chat")}>
              <${Select} aria-label=${t("Chat")} value=${form.chatId} disabled=${disabled} onChange=${(event) => edit({ chatId: event.target.value })}>
                <option value="">${chats === null ? t("Loading…") : chats.length ? t("Choose a chat") : t("No chats yet")}</option>
                ${(chats ?? []).map((chat) => html`<option key=${chat.id} value=${chat.id}>${chat.title}</option>`)}
              </${Select}>
            </${SettingRow}>
          ` : null}
          ${isNew ? html`
            <${SettingRow} data-routine-new-deliver-to title=${t("Send results to")} description=${t("You are always notified.")}>
              <${Select} aria-label=${t("Send results to")} value=${form.deliverTo} disabled=${disabled} onChange=${(event) => edit({ deliverTo: event.target.value })}>
                ${chatOptions(connections, null, newDeliveryLabel(form.targetKind)).map((option) => html`<option key=${option.value} value=${option.value}>${option.label}</option>`)}
              </${Select}>
            </${SettingRow}>
          ` : null}
        </${Section}>
        <h3 class="settings-heading">${t("Frequency")}</h3>
        <${Section}>
          <${SettingRow} title=${t("Repeat")}>
            <${Select} aria-label=${t("Repeat")} value=${form.frequency} disabled=${disabled} onChange=${(event) => { edit({ frequency: event.target.value }); setFieldErrors((errors) => errors.filter((error) => error.field === SCHEDULE_FIELDS.budget)); }}>
              ${FREQUENCIES.map(([value, label]) => html`<option key=${value} value=${value}>${label}</option>`)}
            </${Select}>
          </${SettingRow}>
          ${form.frequency === "weekly" ? html`<${SettingRow} title=${WEEKDAY_FIELD}><${Select} aria-label=${WEEKDAY_FIELD} value=${form.day} disabled=${disabled} onChange=${(event) => edit({ day: event.target.value })}>${WEEKDAYS.map((label, index) => html`<option key=${label} value=${String(index)}>${label}</option>`)}</${Select}></${SettingRow}>` : null}
          ${form.frequency === "hourly" ? html`<${SettingRow} title=${t("Minute past the hour")}><input class="settings-input is-short" type="number" min="0" max="59" aria-label=${t("Minute past the hour")} ...${invalidProps(SCHEDULE_FIELDS.minute)} value=${form.minute} disabled=${disabled} onInput=${(event) => editField(SCHEDULE_FIELDS.minute, { minute: event.target.value })} /></${SettingRow}>` : null}
          ${["daily", "weekdays", "weekly"].includes(form.frequency) ? html`<${SettingRow} title=${t("At")}><input class="settings-input" type="time" aria-label=${t("At")} value=${form.time} disabled=${disabled} onInput=${(event) => edit({ time: event.target.value })} /></${SettingRow}>` : null}
          ${form.frequency === "custom" ? html`<${SettingRow} title=${t("Cron expression")}><input class="settings-input" type="text" aria-label=${t("Cron expression")} ...${invalidProps(SCHEDULE_FIELDS.expression)} value=${form.expression} disabled=${disabled} onInput=${(event) => editField(SCHEDULE_FIELDS.expression, { expression: event.target.value })} /></${SettingRow}>` : null}
          ${form.frequency !== "manual" ? html`<${SettingRow} title=${t("Timezone")}><input class="settings-input" type="text" aria-label=${t("Timezone")} ...${invalidProps(SCHEDULE_FIELDS.timezone)} value=${form.timezone} disabled=${disabled} onInput=${(event) => editField(SCHEDULE_FIELDS.timezone, { timezone: event.target.value })} /></${SettingRow}>` : null}
          <${SettingRow} title=${t("Run budget (USD)")}><input class="settings-input is-short" type="text" inputmode="decimal" aria-label=${t("Run budget (USD)")} ...${invalidProps(SCHEDULE_FIELDS.budget)} placeholder=${t("No limit")} value=${form.budget} disabled=${disabled} onInput=${(event) => editField(SCHEDULE_FIELDS.budget, { budget: event.target.value.trim() })} /></${SettingRow}>
        </${Section}>
        ${Object.values(SCHEDULE_FIELDS).map(fieldErrorLine)}
        <details data-routine-options>
          <summary>${t("More options")}</summary>
        <label class="field"><span>${t("Description")}</span><textarea rows="2" aria-label=${t("Description")} value=${form.description} disabled=${disabled} onInput=${(event) => edit({ description: event.target.value })}></textarea></label>
        </details>
        ${dirty && !archived ? html`
          <div class="settings-row">
            <button type="button" class="ui-button" data-variant="default" data-size="sm" disabled=${busy || invalid} data-routine-save onClick=${submit}>${busy ? t("Saving…") : isNew ? t("Create Automation") : t("Save")}</button>
            <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => (routine ? (setForm(formOf(routine)), setDirty(false)) : onBack())}>${t("Cancel")}</button>
          </div>
        ` : null}
      ` : null}
      <${RoutineExtras} routine=${routine} disabled=${busy} onDeliverySaved=${() => { if (error === creationError) setError(null); }} />
      ${isNew ? null : html`<${Runs} runs=${runs} error=${runsError} busy=${busy} onOpen=${openRun} onRetry=${loadRuns}
        onMore=${() => bridge.routines.runs({ id, cursor: runs.cursor }).then((next) => setRuns({ ...next, items: [...runs.items, ...next.items] }), (cause) => setRunsError(cause.message))} />`}
    </div>
  `;
}

function targetLabel(routine, chats, agentNames) {
  if (routine.target?.type === "session") {
    const chat = chats?.find((entry) => entry.sessionId === routine.target.session_id);
    return chat ? t("In {title}", { title: chat.title }) : t("In an existing chat");
  }
  const name = agentNames?.[routine.target?.agent];
  return name ? t("New chat with {name}", { name }) : t("New chat each run");
}

async function agentNamesOf(routines) {
  const ids = routines.filter((routine) => routine.target?.type === "new_session" && routine.target.agent).map((routine) => routine.target.agent);
  if (!ids.length) return {};
  const [agents, catalog] = await Promise.all([bridge.routines.agents({ ids }), bridge.catalog.agents({}).catch(() => [])]);
  const engine = (type) => catalog.find((entry) => entry.kind === "engine" && entry.engine_type === type)?.name;
  return Object.fromEntries(agents.map((agent) => [agent.id, agent.name || engine(agent.agentType) || t("its agent")]));
}

function Row({ routine, chats, agentNames, onOpen, actions = null }) {
  const deleted = Boolean(routine.archived_at);
  const paused = !deleted && routine.status === "paused";
  const failed = paused && routine.paused_reason?.type === "error";
  const next = !deleted && !paused ? routine.schedule?.upcoming_runs_at?.[0] : null;
  const last = routine.schedule?.last_run_at;
  const row = html`
    <button type="button" class="setting setting-button" data-routine=${routine.id} aria-label=${t("Open {name}", { name: routine.name })} onClick=${onOpen}>
      <span class="setting-icon"><${Icon} name="history" size=${16} /></span>
      <span class="setting-text"><strong>${routine.name}</strong><span>${cadenceLabel(routine)} · ${targetLabel(routine, chats, agentNames)}</span></span>
      ${deleted ? html`<span class="grant">${t("Deleted")}</span>` : null}
      ${paused ? html`<span class=${failed ? "grant is-alert" : "grant"}>${failed ? t("Paused after a failed run") : t("Paused")}</span>` : null}
      ${next ? html`<span class="grant">${nextRunLabel(routine)}</span>` : null}
      ${!next && !paused && !deleted && last ? html`<span class="grant">${t("Last run {when}", { when: when(last) })}</span>` : null}
      ${actions ? null : html`<${Icon} name="chevron" size=${14} />`}
    </button>
  `;
  return actions ? html`<div class="agent-routine-row" data-agent-routine=${routine.id}>${row}<span class="agent-routine-actions">${actions}</span></div>` : row;
}

/**
 * Automations: the tasks the person's agents run on a schedule, with an editor and each one's runs, and the
 * workspace's rules when the person may set them; `initialId` opens one. With `agentId` it is that agent's Routines:
 * only the routines that run it, each with Run now and a menu to Pause or Resume and Delete, and a new one runs it.
 */
export function Automations(props) {
  return html`<${CloudGate} feature="Automations"><${AutomationsContent} ...${props} /></${CloudGate}>`;
}

function AgentRoutineActions({ routine, busy, onAct }) {
  return html`
    <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} data-agent-routine-run=${routine.id} onClick=${() => onAct(routine, "run")}><${Icon} name="lucide-play" size=${12} /> ${t(AGENT_DETAILS_COPY.run)}</button>
    <${RowMenu} label=${t("More actions for {name}", { name: routine.name })} disabled=${busy} items=${[
      { id: "pause", label: t(routine.status === "paused" ? AGENT_DETAILS_COPY.resume : AGENT_DETAILS_COPY.pause), run: () => onAct(routine, routine.status === "paused" ? "unpause" : "pause") },
      { id: "delete", label: t(AGENT_DETAILS_COPY.remove), run: () => onAct(routine, "archive") },
    ]} />
  `;
}

function AutomationsContent({ openChat, initialId = null, agentId = null }) {
  const [page, setPage] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(initialId);
  const [showDeleted, setShowDeleted] = useState(false);
  const [chats, setChats] = useState(null);
  const [rules, setRules] = useState(false);
  const [view, setView] = useState("list");
  const [created, setCreated] = useState(null);
  const [creationError, setCreationError] = useState(null);
  const [agentNames, setAgentNames] = useState({});

  const load = useCallback(() => {
    setError(null);
    bridge.routines.list({}).then((next) => { setPage(next); agentNamesOf(next.items).then(setAgentNames, () => {}); }, (cause) => setError(cause.message));
  }, []);
  useEffect(() => {
    load();
    bridge.chats.list().then(setChats, () => setChats([]));
    bridge.rules.read().then((list) => setRules(list.enabled === true && list.can_edit === true), () => setRules(false));
  }, [load]);

  const [busy, setBusy] = useState(null);
  const act = async (routine, verb) => {
    setBusy(routine.id);
    setError(null);
    try {
      const answer = await bridge.routines.action({ id: routine.id, verb });
      if (answer?.cancelled) return;
      if (verb === "run" && answer?.run?.error) setError(answer.run.error.message);
      load();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(null);
    }
  };

  if (selected) return html`<${Editor} key=${selected} id=${selected} chats=${chats} agentNames=${agentNames} openChat=${openChat} defaultAgentId=${agentId} justCreated=${created === selected} creationError=${created === selected ? creationError : null} onCreated=${(id, error, routine) => { setCreated(id); setCreationError(error); setSelected(id); void agentNamesOf([routine]).then((names) => setAgentNames((current) => ({ ...current, ...names })), () => {}); }} onBack=${() => { setSelected(null); setCreated(null); load(); }} />`;
  if (agentId) {
    const mine = page ? page.items.filter((routine) => runsAgent(routine, agentId)) : null;
    const newRoutine = html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-agent-routine-new onClick=${() => setSelected("new")}><${Icon} name="plus" size=${12} /> ${t(AGENT_DETAILS_COPY.newRoutine)}</button>`;
    return html`
      <div class="settings-stack" data-agent-routines=${agentId}>
        ${error ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${load}>${t("Try again")}</button>`}>${error}</${StatePanel}>` : null}
        ${!mine && !error ? html`<${SkeletonRows} rows=${3} label=${t("Loading automations")} />` : null}
        ${mine && mine.length === 0 ? html`<p class="quiet">${t(AGENT_DETAILS_COPY.routinesEmpty)}</p>` : null}
        ${mine?.length ? html`<${Section} data-routine-list>${mine.map((routine) => html`<${Row} key=${routine.id} routine=${routine} chats=${chats} agentNames=${agentNames} onOpen=${() => setSelected(routine.id)} actions=${html`<${AgentRoutineActions} routine=${routine} busy=${busy !== null} onAct=${act} />`} />`)}</${Section}>` : null}
        ${mine ? html`<div class="settings-row">${newRoutine}</div>` : null}
      </div>
    `;
  }
  const live = page?.items.filter((routine) => !routine.archived_at) ?? [];
  const deleted = page?.items.filter((routine) => routine.archived_at) ?? [];
  const paused = live.filter((routine) => routine.status === "paused").length;
  const newButton = (primary) => html`<button type="button" class="ui-button" data-variant=${primary ? "default" : "secondary"} data-size="sm" data-new-routine onClick=${() => setSelected("new")}><${Icon} name="plus" size=${12} /> ${t("New automation")}</button>`;
  return html`
    <div class="settings-stack" data-routines>
      <div class="settings-row"><span class="quiet" data-routine-summary>${page ? `${t("{count} active", { count: live.length - paused })}${paused ? ` · ${t("{count} paused", { count: paused })}` : ""}` : ""}</span><span class="toolbar-space"></span>${newButton(true)}</div>
      ${error ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${load}>${t("Try again")}</button>`}>${error}</${StatePanel}>` : null}
      ${!page && !error ? html`<${SkeletonRows} rows=${3} label=${t("Loading")} />` : null}
      ${page && live.length === 0 ? html`<${StatePanel} icon="history" title=${t("No automations yet")} action=${newButton(false)}>${t("A morning summary, a weekly report, an hourly check.")}<//>` : null}
      ${live.length ? html`<${Section} data-routine-list>${live.map((routine) => html`<${Row} key=${routine.id} routine=${routine} chats=${chats} agentNames=${agentNames} onOpen=${() => setSelected(routine.id)} />`)}</${Section}>` : null}
      ${deleted.length ? html`<div class="settings-row"><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => setShowDeleted((value) => !value)}>${showDeleted ? t("Hide Deleted") : t("Show Deleted ({count})", { count: deleted.length })}</button></div>` : null}
      ${showDeleted && deleted.length ? html`<${Section} data-routine-deleted>${deleted.map((routine) => html`<${Row} key=${routine.id} routine=${routine} chats=${chats} agentNames=${agentNames} onOpen=${() => setSelected(routine.id)} />`)}</${Section}>` : null}
      ${page?.hasMore ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => bridge.routines.list({ cursor: page.cursor }).then((next) => setPage({ ...next, items: [...page.items, ...next.items] }), (cause) => setError(cause.message))}>${t("Load more")}</button>` : null}
      ${rules ? html`<p class="quiet" data-rules-link><button type="button" class="link" data-tooltip=${t("Block, ask first or get notified when a chat starts or an agent uses a tool.")} onClick=${() => openPage("settings", { section: "rules" })}>${t("Workspace rules")}</button></p>` : null}
    </div>
  `;
}
