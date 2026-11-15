import { agentPromptTarget } from "./library-share-model.mjs";
import { agentPromptSource } from "./document-sources.mjs";
import { registerDocumentSource } from "./preview.mjs";
import { openDocument } from "./artifacts.mjs";
import { currentWorkspace } from "./thread-actions.mjs";
import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import { mountYourAgents } from "/editors/catalog.mjs";
import { CatalogIsland, clearCatalogSlot, renderCatalogSlot } from "./catalog-island.mjs";
import * as bridge from "./bridge.mjs";
import { Automations } from "./settings-automations.mjs";
import { AGENT_DETAILS_COPY, AGENT_DETAIL_PARTS, agentRecordLine, answersIn, sameResourceId } from "./web-agent-details.mjs";
import { MarketMark } from "./market-parts.mjs";
import { Choice, EngineChoice } from "./engine-choice.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { RowMenu } from "./library-parts.mjs";
import { openPage, usePageShown } from "./pages.mjs";
import { unchanged } from "./page-memory.mjs";
import { PluginList, usePluginLayer } from "./plugin-list.mjs";
import { AGENT_PERMISSIONS_LABEL, AgentPermissions, agentPermissionsShown } from "./agent-permissions.mjs";
import { PLUGINS_COPY, parsePluginId } from "./web-plugins.mjs";
import { LIST_SEPARATOR, t } from "./i18n.mjs";
import { agentsMatching, declarationOf, engineLine, engineShown, needsAccountSetup, settingsChange, settingsEngines, supportChanged } from "./my-agents-model.mjs";
import { Button, Dialog, Notice, PageFrame, Switch, StatePanel, Section, Select } from "./parts.mjs";

registerDocumentSource({
  match: source => Boolean(source.agentPromptId),
  open: async source => {
    const documentSource = agentPromptSource(bridge.agents, { agentId: source.agentPromptId });
    const body = await documentSource.read();
    return { documentSource, kind: "markdown", title: source.name, text: body.text };
  },
});

const SAVED_PREFIX = "saved:";
const CHANNEL_NAMES = { telegram: "Telegram", slack: "Slack", discord: "Discord", whatsapp: "WhatsApp", email: "Email", imessage: "iMessage", sms: "SMS", wechat: "WeChat", feishu: "Feishu", lark: "Lark", teams: "Microsoft Teams", line: "LINE" };

const listeners = new Set();
let savedAgents = [];
let savedWorkspace = null;
let savedRead = 0;

/** The key the new-chat agent picker knows one of the person's saved agents by. */
export const savedAgentKey = (id) => `${SAVED_PREFIX}${id}`;

/** Reads the person's own agents again and tells everything that watches them. */
export function refreshSavedAgents() {
  const workspace = currentWorkspace();
  const read = ++savedRead;
  if (savedWorkspace !== workspace) { savedWorkspace = workspace; savedAgents = []; }
  return bridge.agents.composer().then((list) => {
    if (read !== savedRead || workspace !== currentWorkspace()) return [];
    savedAgents = list;
    listeners.forEach((listener) => listener(list));
    return list;
  }, () => savedWorkspace === currentWorkspace() ? savedAgents : []);
}

/** Calls `listener` with the person's own agents now and whenever they change; returns the stop. */
export function watchSavedAgents(listener) {
  listeners.add(listener);
  savedWorkspace = currentWorkspace();
  savedAgents = [];
  listener(savedAgents);
  void refreshSavedAgents();
  return () => listeners.delete(listener);
}

/**
 * The agents a new chat can start on: the engines, then the person's own
 * agents, each offered with the models its engine runs and its own model
 * first. A saved agent carries `agentId` and the `engineType` it is fixed to.
 */
export function withSavedAgents(engines, saved) {
  if (!engines) return engines;
  const own = saved.flatMap((agent) => {
    const engine = engines.find((entry) => entry.agentType === agent.agentType);
    if (!engine) return [];
    return [{ ...engine, agentType: savedAgentKey(agent.id), engineType: agent.agentType, agentId: agent.id, name: agent.name, defaultModel: engine.models.some((model) => model.id === agent.llm) ? agent.llm : engine.defaultModel }];
  });
  return [...engines, ...own];
}

const channelName = (id) => CHANNEL_NAMES[id] ?? `${id.charAt(0).toUpperCase()}${id.slice(1)}`;

function describeSupport(support, channels) {
  const allowed = support.channels === "all" ? t("All chat apps") : support.channels.length === 0 ? t("No chat apps") : channels.filter((id) => support.channels.includes(id)).map(channelName).join(LIST_SEPARATOR);
  return `${allowed} · ${t(support.connectors === "none" ? "No apps" : "Apps")}`;
}

function IntegrationFields({ channels, allowed, connectors, disabled, onAllowed, onConnectors }) {
  const flip = (id) => {
    const next = new Set(allowed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onAllowed(next);
  };
  return html`
    <${Section} class="agents-checks" role="group" aria-label=${t("Integrations")}>
      ${channels.map((id) => html`
        <label class="setting" key=${id}><span class="setting-text"><strong>${channelName(id)}</strong></span><${Switch} label=${t("Allow {name}", { name: channelName(id) })} checked=${allowed.has(id)} disabled=${disabled} onChange=${() => flip(id)} /></label>
      `)}
      <label class="setting"><span class="setting-text"><strong>${t("Apps")}</strong><span>${t("May use connected apps on a person's behalf")}</span></span><${Switch} label=${t("Allow apps")} checked=${connectors} disabled=${disabled} onChange=${onConnectors} /></label>
    </${Section}>
  `;
}

const ACCOUNT_VALUE_LIMIT = 10000;
const fileTypes = (kind) => (kind === "json" ? ".json" : kind === "yaml" ? ".yaml,.yml" : kind === "toml" ? ".toml" : ".json,.yaml,.yml,.toml,.conf,.txt");

/** A fresh, write-only account setup for an agent: the first way to set it up and no values. */
export const initialAccountSetup = (account) => ({ mode: account?.modes[0]?.id ?? "", values: {} });

/** What stops an account setup from being saved, in the web form's words; null when it can be. */
export function accountSetupProblem(account, setup) {
  const mode = account?.modes.find((entry) => entry.id === setup.mode);
  if (!mode) return t("Choose a supported account setup.");
  const missing = mode.fields.find((field) => field.required && !String(setup.values[field.key] ?? "").trim());
  return missing ? `Enter ${missing.label}.` : null;
}

function AccountFields({ account, value, onChange, disabled }) {
  const [fileError, setFileError] = useState(null);
  const mode = account.modes.find((entry) => entry.id === value.mode) ?? account.modes[0];
  if (!mode) return null;
  const setField = (key, content) => onChange({ ...value, mode: mode.id, values: { ...value.values, [key]: content } });
  const readFile = async (field, file) => {
    setFileError(null);
    setField(field.key, "");
    if (!file) return;
    if (file.size > ACCOUNT_VALUE_LIMIT) { setFileError(`${field.label} must be no larger than 10 KB.`); return; }
    try { setField(field.key, await file.text()); } catch { setFileError(`${field.label} could not be read. Choose the file again.`); }
  };
  return html`
    <div class="agents-account" data-account-fields=${mode.id}>
      ${account.modes.length > 1 ? html`<${Choice} label=${t("Account setup")} value=${mode.id} disabled=${disabled} entries=${account.modes.map((entry) => ({ value: entry.id, name: entry.label }))} onChange=${(next) => { setFileError(null); onChange({ mode: next, values: {} }); }} />` : null}
      ${mode.instructions.map((line, index) => html`<p key=${index} class="agents-hint">${line}</p>`)}
      ${mode.fields.map((field) => html`
        <label class="field" key=${`${mode.id}-${field.key}`}><span>${field.label}${field.required ? "" : t(" (optional)")}</span>
          ${field.file || field.environment ? html`
            <input type="file" accept=${fileTypes(field.kind)} aria-label=${field.label} disabled=${disabled} onChange=${(event) => readFile(field, event.target.files?.[0] ?? null)} />
            ${value.values[field.key] ? html`<span class="agents-hint">${t("Configuration loaded. Its contents are kept private.")}</span>` : null}
          ` : field.options ? html`
            <${Select} aria-label=${field.label} value=${value.values[field.key] ?? ""} disabled=${disabled} onChange=${(event) => setField(field.key, event.target.value)}>
              <option value="" disabled selected=${!value.values[field.key]}>${t("Choose {thing}", { thing: field.label.toLowerCase() })}</option>
              ${field.options.map((option) => html`<option key=${option.value} value=${option.value} selected=${value.values[field.key] === option.value}>${option.label}</option>`)}
            </${Select}>
          ` : html`
            <input type=${["secret", "json", "yaml", "toml"].includes(field.kind) ? "password" : field.kind === "url" ? "url" : "text"} autocomplete="off" maxlength=${ACCOUNT_VALUE_LIMIT}
              aria-label=${field.label} value=${value.values[field.key] ?? ""} disabled=${disabled} onInput=${(event) => setField(field.key, event.target.value)} />
          `}
        </label>
      `)}
      <p class="agents-hint">${t(mode.interactiveLogin ? "Start a task after saving to continue the provider's sign-in. Saving these settings does not connect the account."
        : mode.fields.length === 0 ? "This setup does not require an account key. Its model or service must still be available to the agent."
        : "Account details and configuration are stored encrypted for this agent. Your provider bills model usage. New tasks use the saved settings.")}</p>
      <p><button type="button" class="link" onClick=${() => bridge.app.openExternal({ url: mode.source })}>${t("Setup guide")}</button></p>
      ${fileError ? html`<${Notice} tone="danger">${fileError}<//>` : null}
    </div>
  `;
}

function AccountSheet({ agent, onClose }) {
  const [account, setAccount] = useState(null);
  const [setup, setSetup] = useState({ mode: "", values: {} });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    bridge.agents.form().then((form) => {
      const found = form.accounts?.[agent.agentType] ?? null;
      setAccount(found);
      setSetup(initialAccountSetup(found));
    }, (cause) => setError(cause.message));
  }, [agent.agentType]);
  const save = async (event) => {
    event.preventDefault();
    if (busy || !account) return;
    const problem = accountSetupProblem(account, setup);
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    try {
      await bridge.agents.setAccount({ id: agent.id, accountSetup: setup });
      const mode = account.modes.find((entry) => entry.id === setup.mode);
      onClose(t(mode?.interactiveLogin ? "Settings saved. Start a task to continue signing in." : "Settings saved. Start a new task to use them."));
    } catch (cause) {
      setError(cause.message);
      setBusy(false);
    }
  };
  return html`
    <${Dialog} title=${t("{name}: account setup", { name: agent.name })} size="wide" dismissible=${!busy} onClose=${() => onClose(null)}>
      <form class="form" data-agent-account=${agent.id} onSubmit=${save}>
        ${account ? html`<${AccountFields} account=${account} value=${setup} onChange=${setSetup} disabled=${busy} />` : error ? null : html`<p class="quiet"><${Spinner} /> ${t("Loading…")}</p>`}
        <p class="agents-hint">${t("Saving replaces this agent's account setup for new tasks. Fill in every required field; saved credentials are never displayed.")}</p>
        ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
        <div class="sheet-buttons">
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => onClose(null)}>${t("Cancel")}</button>
          <button type="submit" class="ui-button" data-variant="default" data-size="sm" disabled=${busy || !account}>${t(busy ? "Saving…" : "Save Settings")}</button>
        </div>
      </form>
    <//>
  `;
}

function NewAgentSheet({ engines, onClose, onCreated }) {
  const [form, setForm] = useState(null);
  const [catalog, setCatalog] = useState(null);
  const [name, setName] = useState("");
  const [job, setJob] = useState("");
  const [engine, setEngine] = useState(() => ({ agentType: engines[0].agentType, llm: engines[0].defaultModel, effort: null }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [requestId] = useState(() => crypto.randomUUID().replace(/-/g, ""));
  const [setup, setSetup] = useState({ mode: "", values: {} });

  useEffect(() => {
    bridge.agents.form().then(setForm, (cause) => setError(cause.message));
    bridge.composer.catalog().then(setCatalog, (cause) => setError(cause.message));
  }, []);

  const agent = engines.find((entry) => entry.agentType === engine.agentType) ?? engines[0];
  const model = agent.models.find((entry) => entry.id === engine.llm) ?? agent.models[0];
  const effort = model.efforts.some((entry) => entry.value === engine.effort) ? engine.effort : null;
  const ready = form && catalog;
  const account = needsAccountSetup(form?.accounts, agent.agentType, model.id) ? form.accounts[agent.agentType] : null;
  const accountSetup = account && account.modes.some((entry) => entry.id === setup.mode) ? setup : initialAccountSetup(account);
  const submit = async (event) => {
    event.preventDefault();
    if (busy || !ready || !name.trim()) return;
    const problem = account ? accountSetupProblem(account, accountSetup) : null;
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    try {
      const { agentId } = await bridge.agents.create({
        requestId, name, description: job, agentType: agent.agentType, llm: model.id, reasoningEffort: effort ?? undefined,
        capabilities: catalog.defaultCapabilities, skillIds: [],
        ...(account ? { accountSetup } : {}),
      });
      await refreshSavedAgents();
      onCreated(agentId);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  };

  return html`
    <${Dialog} title=${t("New agent")} size="wide" dismissible=${!busy} onClose=${onClose}>
      <form class="form" data-new-agent onSubmit=${submit}>
        <label class="field"><span>${t("Name")}</span>
          <input type="text" value=${name} maxlength=${form?.nameMax ?? 60} placeholder=${t("Research assistant")} aria-label=${t("Agent name")} autofocus onInput=${(event) => setName(event.target.value)} />
        </label>
        <label class="field"><span>${t(AGENT_DETAILS_COPY.job)}</span>
          <textarea rows="2" value=${job} maxlength=${form?.jobMax ?? 500} placeholder=${t("What it does for you, in a sentence or two")} aria-label=${t(AGENT_DETAILS_COPY.job)} data-new-agent-job onInput=${(event) => setJob(event.target.value)}></textarea>
        </label>
        <div class="field"><span>${t("Engine and model")}</span>
          <div class="agents-engine">
            <${EngineChoice} agents=${engines} agent=${agent} llm=${model.id} effort=${effort} defaultEffort="Auto" disabled=${busy}
              onAgent=${(agentType) => setEngine({ agentType, llm: engines.find((entry) => entry.agentType === agentType).defaultModel, effort: null })}
              onModel=${(llm) => setEngine({ ...engine, llm, effort: null })} onEffort=${(value) => setEngine({ ...engine, effort: value || null })} />
          </div>
          <p class="agents-hint">${t("Every plugin you added is available to it. You can switch one off later in its details.")}</p>
          ${account ? html`<${AccountFields} key=${agent.agentType} account=${account} value=${accountSetup} onChange=${setSetup} disabled=${busy} />` : null}
        </div>
        ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
        <div class="sheet-buttons">
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${onClose}>${t("Cancel")}</button>
          <button type="submit" class="ui-button" data-variant="default" data-size="sm" disabled=${busy || !ready || !name.trim()}>${busy ? t("Creating…") : t("Create agent")}</button>
        </div>
      </form>
    <//>
  `;
}

/** An agent's Plugins: everything added to the workspace, each with its "Off for this agent" switch. */
function AgentPlugins({ agentId, children }) {
  const layer = usePluginLayer({ agentId });
  return html`
    <${DetailPart} part="plugins"><div class="agent-plugins" data-agent-plugins>
      ${children}
      ${layer.plugins === null ? html`<p class="quiet"><${Spinner} /> ${t("Loading plugins…")}</p>` : null}
      ${layer.error ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${layer.reload}>${t("Try again")}</button>`}>${layer.error}</${StatePanel}>` : null}
      ${layer.failure ? html`<${StatePanel} kind="error" inline>${layer.failure}</${StatePanel}>` : null}
      ${layer.plugins?.length ? html`<${PluginList} plugins=${layer.plugins} layer="agent" layers=${layer.layers} busy=${layer.busy} compact label=${t("Plugins")}
        onOpen=${openPluginPage} onSwitch=${layer.toggle} />` : null}
      ${layer.plugins && !layer.plugins.length && !layer.error ? html`<p class="quiet">${t(PLUGINS_COPY.empty)}</p>` : null}
    </div><//>
  `;
}

function openPluginPage(plugin) {
  const parsed = parsePluginId(plugin.id);
  openPage("plugins", parsed?.source === "mac" ? { id: parsed.key } : { plugin: plugin.id });
}

function DetailPart({ part, open = false, children }) {
  const label = part === "permissions" ? AGENT_PERMISSIONS_LABEL : AGENT_DETAIL_PARTS.find((entry) => entry.id === part).label;
  if (part === "overview") return html`<section class="agent-part" data-agent-part=${part} aria-label=${t(label)}>${children}</section>`;
  return html`<details class="setting-disclosure" data-agent-part=${part} aria-label=${t(label)} open=${open}><summary class="setting"><span class="setting-text"><strong>${t(label)}</strong></span><${Icon} name="lucide-chevron-right" size=${16} /></summary><div class="setting-disclosure-body">${children}</div></details>`;
}

function AgentDetailsSheet({ agent, engines, openChat, onClose, part = null, routine = null }) {
  const [detail, setDetail] = useState(null);
  const [support, setSupport] = useState(null);
  const [channels, setChannels] = useState([]);
  const [allowed, setAllowed] = useState(new Set());
  const [connectors, setConnectors] = useState(true);
  const [name, setName] = useState(agent.name);
  const [engine, setEngine] = useState({ agentType: agent.agentType, llm: agent.llm, effort: agent.reasoningEffort ?? null });
  const [record, setRecord] = useState(null);
  const [chats, setChats] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    Promise.all([bridge.agents.read({ id: agent.id }), bridge.agents.form()]).then(([read, form]) => {
      const stored = read.connectionSupport ?? { channels: "all", connectors: "all" };
      const allowedNow = new Set(stored.channels === "all" ? form.channels : stored.channels);
      setChannels(form.channels);
      setAllowed(allowedNow);
      setConnectors(stored.connectors !== "none");
      setSupport(declarationOf(allowedNow, stored.connectors !== "none", form.channels));
      setDetail(read);
    }, (cause) => setError(cause.message));
    bridge.agents.record().then(setRecord, () => setRecord([]));
    bridge.channels.list().then((answer) => setChats(answer.chats ?? []), () => setChats(false));
  }, [agent.id]);
  useEffect(() => {
    if (part && detail) document.querySelector(`[data-agent-part="${part}"]`)?.scrollIntoView({ block: "start" });
  }, [part, Boolean(detail)]);

  const { choice, model, effort } = engineShown({ agent, engines, engine });
  const settings = settingsChange({ agent, engines, name, engine });
  const declared = declarationOf(allowed, connectors, channels);
  const integrationsChanged = Boolean(support) && supportChanged(support, declared);
  const savedModel = engines.find((entry) => entry.agentType === agent.agentType)?.models.find((entry) => entry.id === agent.llm);
  const recordLine = record ? agentRecordLine(record, agent.id, t) : null;
  const answering = Array.isArray(chats) && detail ? chats.filter((chat) => answersIn({ status: "CONNECTED", bound_session: chat.boundSession ? { id: chat.boundSession, label: "" } : null }, [detail.defaultSessionId])) : [];
  const goTo = (page, payload = null) => { onClose(false); openPage(page, payload); };

  const save = async () => {
    if (busy || !detail || !name.trim() || (!settings && !integrationsChanged)) return;
    setBusy(true);
    setError(null);
    try {
      if (settings) await bridge.agents.update({ id: agent.id, settings });
      if (integrationsChanged) await bridge.agents.setSupport({ id: agent.id, connectionSupport: declared });
      void refreshSavedAgents();
      onClose(true);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  };

  return html`
    <${PageFrame} name="detail" title=${agent.name} back=${{ label: t("Agents"), onClick: () => onClose(false) }}>
      <div class="form agent-details" data-edit-agent=${agent.id}>
        <${DetailPart} part="overview">
          <${Section} data-agent-overview>
            ${detail ? html`<div class="setting" data-agent-job><span class="setting-text"><strong>${t(AGENT_DETAILS_COPY.job)}</strong><span>${detail.description?.trim() || t(AGENT_DETAILS_COPY.noJob)}</span></span></div>` : null}
            ${recordLine ? html`<div class="setting" data-agent-record><span class="setting-text"><strong>${t(AGENT_DETAILS_COPY.record)}</strong></span><span class="setting-value">${recordLine}</span></div>` : null}
            <label class="setting"><span class="setting-text"><strong>${t("Name")}</strong></span>
              <input class="setting-field ui-input" type="text" value=${name} maxlength="60" aria-label=${t("Agent name")} disabled=${busy} onInput=${(event) => setName(event.target.value)} />
            </label>
            ${choice && model ? html`<${EngineChoice} agents=${engines} agent=${choice} llm=${model.id} effort=${effort} defaultEffort="Default" disabled=${busy} rows=${{ agent: t(AGENT_DETAILS_COPY.engine), modelLine: savedModel?.price?.text }}
              onAgent=${(agentType) => setEngine({ agentType, llm: engines.find((entry) => entry.agentType === agentType).defaultModel, effort: null })}
              onModel=${(llm) => setEngine({ ...engine, llm, effort: null })} onEffort=${(value) => setEngine({ ...engine, effort: value || null })} />` : html`<div class="setting"><span class="setting-text"><strong>${t(AGENT_DETAILS_COPY.engine)}</strong></span><span class="setting-value">${agent.agentName} · ${agent.modelName}</span></div>`}
            <button type="button" class="setting setting-button" data-agent-instructions onClick=${() => { onClose(false); openDocument(agentPromptTarget(agent.id, { name: t("{name} instructions", { name: agent.name }), workspace: currentWorkspace() }), { label: t("Instructions"), chat: { id: "library" }, replace: true }); }}>
              <span class="setting-text"><strong>${t(AGENT_DETAILS_COPY.instructions)}</strong><span>${t(AGENT_DETAILS_COPY.instructionsLine)}</span></span><${Icon} name="chevron" size=${14} />
            </button>
          </${Section}>
          ${settings ? html`<p class="agents-hint" data-applies-new-chats>${t("Applies to new chats. Chats already running keep the engine they started on.")}</p>` : null}
        <//>
        <${Section}>
        <${DetailPart} part="routines" open=${part === "routines"}>
          <${Automations} agentId=${agent.id} initialId=${routine} openChat=${(id) => { onClose(false); openChat?.(id); }} />
        <//>
        <${AgentPlugins} agentId=${agent.id}>
          <div data-agent-answers>
            <div class="setting"><span class="setting-text"><strong>${t(AGENT_DETAILS_COPY.answers)}</strong>${chats === false ? html`<span role="alert">${t("Your chats could not be loaded.")}</span>` : chats !== null && detail && !answering.length ? html`<span>${t(AGENT_DETAILS_COPY.answersEmpty)}</span>` : null}</span>
              ${chats === null || !detail ? html`<${Spinner} />` : html`<button type="button" class="link" data-agent-connect-chat onClick=${() => goTo("plugins", { use: "message" })}>${t(AGENT_DETAILS_COPY.connectChat)}</button>`}
            </div>
            ${(answering ?? []).map((chat) => html`<div class="setting" key=${chat.id} data-agent-chat=${chat.platform}><span class="setting-text"><strong>${channelName(chat.platform)}</strong></span><span class="setting-value">${chat.label}</span></div>`)}
            ${detail ? html`<div class="setting" data-agent-support><span class="setting-text"><span>${describeSupport(declared, channels)}</span></span></div>` : null}
          </div>
          ${detail ? html`<${IntegrationFields} channels=${channels} allowed=${allowed} connectors=${connectors} disabled=${busy} onAllowed=${setAllowed} onConnectors=${setConnectors} />` : null}
        <//>
        ${agentPermissionsShown() ? html`<${DetailPart} part="permissions" open=${part === "permissions"}><${AgentPermissions} agentId=${agent.id} /><//>` : null}
        </${Section}>
        ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
        ${settings || integrationsChanged ? html`<div class="sheet-buttons">
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => onClose(false)}>${t("Close")}</button>
          <button type="button" class="ui-button" data-variant="default" data-size="sm" disabled=${busy || !detail || !name.trim() || (!settings && !integrationsChanged)} onClick=${save}>${busy ? t("Saving…") : t("Save")}</button>
        </div>` : null}
      </div>
    </${PageFrame}>
  `;
}

/** Library › My agents: one row per saved agent, as the web's folder list; a row opens its settings, its ⋯ menu deletes it. It is used from New Chat. */
/**
 * The person's own agents: the Yours cards above Discover on the Agents page,
 * filtered by the page's `query`; each card chats with
 * the agent, opens its settings, and keeps its instructions, account setup and
 * delete in its menu.
 */
export function MyAgentsSection({ options, payload, chooseAgent, openChat = null, query = "", create = 0, onEmpty = null }) {
  const [agents, setAgents] = useState(null);
  const [error, setError] = useState(null);
  const [sheet, setSheet] = useState(payload?.create ? { kind: "new" } : null);
  const [note, setNote] = useState(null);
  const [removeError, setRemoveError] = useState(null);
  const engines = settingsEngines(options);
  const shown = agentsMatching(agents ?? [], query);

  const load = useCallback(() => {
    setError(null);
    return bridge.agents.list().then((next) => setAgents((current) => unchanged(current, next)), (cause) => { setAgents(null); setError(cause.message); });
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => bridge.onRefreshed(["agents"], () => void load()), [load]);
  usePageShown(() => void load());
  useEffect(() => { if (create) setSheet({ kind: "new" }); }, [create]);
  useEffect(() => {
    if (!payload?.agent || !agents) return;
    const agent = agents.find((entry) => sameResourceId(entry.id, payload.agent));
    if (agent) setSheet({ kind: "edit", agent, part: "routines", routine: payload.routine ?? null });
    else openPage("settings", { section: "automations", routine: payload.routine ?? null });
  }, [payload?.agent, payload?.routine, agents === null]);
  const empty = agents?.length === 0 && !error && !note;
  useEffect(() => { onEmpty?.(empty); }, [empty, onEmpty]);

  const remove = async (agent) => {
    setNote(null);
    setRemoveError(null);
    try {
      const { removed } = await bridge.agents.remove({ id: agent.id, name: agent.name, sessionCount: agent.sessionCount });
      if (!removed) return;
      setAgents((current) => (current ?? []).filter((entry) => entry.id !== agent.id));
      setNote(removed === "archived" ? t("{name} was archived.", { name: agent.name }) : t("{name} was deleted.", { name: agent.name }));
      void refreshSavedAgents();
    } catch (cause) {
      setNote(null);
      setRemoveError(`${agent.name} could not be deleted. ${cause.message}`);
    }
  };

  const menu = (agent) => html`<${RowMenu} label=${t("More actions for {name}", { name: agent.name })} source=${agentPromptTarget(agent.id, { name: t("{name} instructions", { name: agent.name }), workspace: currentWorkspace() })} items=${[
    { id: "instructions", label: t("Instructions"), run: () => openDocument(agentPromptTarget(agent.id, { name: t("{name} instructions", { name: agent.name }), workspace: currentWorkspace() }), { label: t("Instructions"), chat: { id: "library" }, replace: true }) },
    { id: "settings", label: t("Settings…"), run: () => setSheet({ kind: "edit", agent }) },
    agent.needsAccount ? { id: "account", label: t("Account setup…"), run: () => setSheet({ kind: "account", agent }) } : null,
    { id: "delete", label: t("Delete agent"), run: () => remove(agent) },
  ].filter(Boolean)} />`;
  const sheets = html`
    ${sheet?.kind === "new" && engines.length ? html`<${NewAgentSheet} engines=${engines} onClose=${() => setSheet(null)} onCreated=${() => { setSheet(null); void load(); void refreshSavedAgents(); }} />` : null}
    ${sheet?.kind === "edit" ? html`<${AgentDetailsSheet} agent=${sheet.agent} part=${sheet.part ?? null} routine=${sheet.routine ?? null} engines=${engines} openChat=${openChat} onClose=${(saved) => { setSheet(null); if (saved) void load(); }} />` : null}
    ${sheet?.kind === "account" ? html`<${AccountSheet} agent=${sheet.agent} onClose=${(saved) => { setSheet(null); if (saved) setNote(saved); }} />` : null}
  `;
  if (empty) return sheets;
  return html`
      <section class="plugin-section" aria-label=${t("Yours")} data-my-agents>
        <div class="plugin-section-head">
          <h3>${t("Yours")}</h3><span class="toolbar-space"></span>
          <${Button} size="sm" data-add-agent disabled=${engines.length === 0} onClick=${() => setSheet({ kind: "new" })}><${Icon} name="plus" size=${16} /> ${t("New agent")}<//>
        </div>
        ${note ? html`<p class="quiet" role="status">${note}</p>` : null}
        ${removeError ? html`<${StatePanel} kind="error" inline data-agent-remove-error>${removeError}</${StatePanel}>` : null}
        ${error ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${load}>${t("Try again")}</button>`}>${t("Your agents could not be loaded.")} ${error}</${StatePanel}>` : null}
        ${agents === null && !error ? html`<p class="quiet"><${Spinner} /> ${t("Loading your agents…")}</p>` : null}
        ${shown.length ? html`
          <${CatalogIsland} mount=${mountYourAgents} props=${{
            agents: shown,
            t,
            onOpen: (agent) => setSheet({ kind: "edit", agent }),
            describe: engineLine,
            render: renderCatalogSlot,
            clear: clearCatalogSlot,
            mark: (agent) => html`<${MarketMark} agent=${{ name: agent.name, engineType: agent.agentType }} size=${40} />`,
            action: (agent) => html`
              <span class="plugin-card-actions" data-market-use onClick=${(event) => event.stopPropagation()} onKeyDown=${(event) => event.stopPropagation()}>
                <button type="button" class="ui-button" data-variant="outline" data-size="sm" aria-label=${t("Use {name}", { name: agent.name })} onClick=${() => chooseAgent(savedAgentKey(agent.id))}>${t("Use")}</button>
                ${menu(agent)}
              </span>
            `,
          }} />
        ` : null}
        ${sheets}
      </section>
    `;
}
