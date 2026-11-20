"use strict";

const { requireExternalOpen } = require("./external-browser");

const { randomUUID } = require("node:crypto");
const { ApiError } = require("./api");
const { readBilling } = require("./billing");
const { createConfirm } = require("./confirm");
const { chatLabel } = require("./channels");
const { linkFor } = require("../shared/link-places.cjs");

const APPEARANCES = new Set(["system", "light", "dark"]);
const ACCENT = /^[a-z]{2,24}$/;
const ROUTINE_VERBS = new Set(["pause", "unpause", "archive", "run", "delete"]);
const ROLES = new Set(["admin", "member"]);
const CARD_AMOUNTS = new Set([10, 20, 50, 100]);
const LANGUAGES = new Set(["en", "zh"]);

/**
 * The interface language: the choice saved in Settings, else the first of
 * macOS's preferred languages the app is published in, else English — the
 * same order agentsky.dev uses (a saved choice, then the browser's language).
 */
function interfaceLanguage(saved, systemLanguages = []) {
  if (LANGUAGES.has(saved)) return saved;
  for (const tag of systemLanguages) {
    const primary = String(tag).toLowerCase().split(/[-_]/)[0];
    if (LANGUAGES.has(primary)) return primary;
  }
  return "en";
}

/** Dollars typed by a person as the platform's cents string, or null when it is not a positive amount with at most two decimals. */
function cents(dollars) {
  const value = String(dollars ?? "").trim().replace(/^\$/, "");
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(value)) return null;
  const amount = Math.round(Number(value) * 100);
  return amount > 0 ? String(amount) : null;
}
const DISCORD = "https://discord.gg/NwYSUYBfjC";

/** The web pages Settings hands off to, by name: `app` is the consumer site, `console` the developer console. */
const WEB_PAGES = {
  vaults: ["console", "/settings/vaults"],
  channels: ["app", "/channels"],
  members: ["app", "/settings/members"],
  memory: ["app", "/settings/memory"],
  privacy: ["app", "/privacy#the-settings-that-control-your-content"],
  help: ["app", "/help"],
  docs: ["app", "/docs"],
  changelog: ["app", "/changelog"],
  "api-keys": ["app", "/developer/api-keys"],
  "delete-account": ["app", "/settings?delete-account=1"],
};

/** The address of a named web page, or null for a name Settings does not know. */
function webPage(name, { appBase, consoleBase }) {
  if (name === "discord") return DISCORD;
  if (!Object.hasOwn(WEB_PAGES, name)) return null;
  const [site, path] = WEB_PAGES[name];
  return `${site === "console" ? consoleBase : appBase}${path}`;
}

const text = (value, limit) => String(value ?? "").slice(0, limit);

/** The routine fields the editor may send, as the platform's routine API takes them; anything else is dropped. */
function keptRunPlace(routine) {
  const target = routine?.target;
  if (target?.type !== "new_session") return {};
  return {
    ...(typeof target.environment_id === "string" ? { environment_id: target.environment_id } : {}),
    ...(Array.isArray(target.vault_ids) ? { vault_ids: target.vault_ids.filter((v) => typeof v === "string") } : {}),
  };
}

function routineBody(fields = {}) {
  const body = {};
  if (typeof fields.name === "string") body.name = text(fields.name, 200);
  if (fields.description === null || typeof fields.description === "string") body.description = fields.description === null ? null : text(fields.description, 2000);
  if (fields.budgetCents === null) body.budget = null;
  else if (typeof fields.budgetCents === "string" && /^[1-9]\d{0,12}$/.test(fields.budgetCents)) body.budget = { type: "limit", max_list_cost: { amount: fields.budgetCents, currency: "USD" } };
  if (fields.schedule === null) body.schedule = null;
  else if (fields.schedule && typeof fields.schedule.expression === "string" && typeof fields.schedule.timezone === "string") {
    body.schedule = { type: "cron", expression: text(fields.schedule.expression, 120).trim(), timezone: text(fields.schedule.timezone, 80).trim() };
  }
  if (typeof fields.prompt === "string") body.initial_events = [{ type: "user.message", content: [{ type: "text", text: text(fields.prompt, 50000) }] }];
  return body;
}

const ROUTINE_SETTINGS = {
  precheck: ["GET", "PUT", "DELETE"],
  "result-email": ["GET", "PUT", "DELETE"],
  "inbound-url": ["GET", "POST", "DELETE"],
  "channel-trigger": ["GET", "PUT", "DELETE"],
  "deliver-to": ["GET", "PUT", "DELETE"],
};
const RULE_EVENTS = ["hook.session_start", "hook.tool_call", "hook.spend", "hook.turn_end"];
const RULE_POINTS = new Set(["session.start", "tool.call", "spend", "turn.end"]);
const RULE_ACTIONS = new Set(["notify", "block", "require_approval", "model_review"]);
const RULE_MATCH = new Set(["amount", "connector_app", "capability_id", "agent_id"]);

/** What an automation setting's PUT sends, as the platform's routine API takes it; anything else is dropped. */
function routineSetting(which, body = {}) {
  if (which === "precheck") return { url: text(body.url, 2000).trim() };
  if (which === "channel-trigger") return { connection_id: text(body.connection_id, 200), ...(body.thread_id ? { thread_id: text(body.thread_id, 200) } : {}), ...(typeof body.text_prefix === "string" && body.text_prefix.trim() ? { text_prefix: text(body.text_prefix.trim(), 200) } : {}) };
  if (which === "deliver-to") return { type: "channel_thread", connection_id: text(body.connection_id, 200) };
  return undefined;
}

/** A workspace rule as the rules API takes it; unknown points, actions and match keys are refused or dropped. */
function ruleBody(rule = {}) {
  if (!RULE_POINTS.has(rule.point) || !RULE_ACTIONS.has(rule.action)) throw new Error("invalid rule");
  const match = Object.fromEntries(Object.entries(rule.match ?? {}).filter(([key, value]) => RULE_MATCH.has(key) && typeof value === "string").map(([key, value]) => [key, text(value, 200)]));
  return { ...(typeof rule.id === "string" ? { id: rule.id } : {}), point: rule.point, match, action: rule.action, webhook_id: typeof rule.webhook_id === "string" ? rule.webhook_id : null, enabled: rule.enabled !== false };
}

/** One connected plan account as Settings lists it; credentials never leave the platform. */
function planRow(plan) {
  return {
    provider: String(plan.provider),
    accountId: plan.accountId ?? null,
    label: plan.label ?? "",
    status: plan.status ?? "",
    useForNewAgents: plan.useForNewAgents === true,
    expiresAt: plan.expiresAt ?? null,
    lastUsedAt: plan.lastUsedAt ?? null,
    observedLimits: plan.observedLimits ?? null,
    agents: Array.isArray(plan.agents) ? plan.agents.length : 0,
    credentialRevision: plan.credentialRevision ?? null,
  };
}

const planPath = (provider, accountId) => `/model-subscriptions/${encodeURIComponent(String(provider))}${accountId ? `?accountId=${encodeURIComponent(String(accountId))}` : ""}`;
const routinePath = (id) => `/routines/${encodeURIComponent(String(id))}`;
const universePath = (slug) => `/universes/${encodeURIComponent(String(slug))}`;

/**
 * Registers what the Settings page asks the main process for: the person's
 * settings on the consumer app, their balance and card, plans, automations,
 * channels and workspace members on the platform, this Mac's appearance, and
 * the web pages a flow is handed to. Returns the shared local setting owners
 * and `applyAppearance()`, to call once the settings store exists. Optional
 * host scope checks run before a setting changes. `onAccent` hears the accent
 * then and on every change, for Quick Ask. `onChanged` publishes committed
 * local preference patches to all app windows without changing their authority.
 * `rendererSender` captures the trusted IPC caller; `onLanguage` excludes only
 * that caller's self-reloading page. `authGeneration` fences late account reads.
 */
function register({ handle, api, authorized: checked, openOutside, dialog, window, nativeTheme, store, appBase, consoleBase, selectedWorkspace = () => "", onAccent = () => {}, onMacOnlyMode = () => {}, systemLanguages = () => [], onLanguage = () => {}, onChanged = () => {}, authGeneration = () => 0, rendererSender = () => undefined }) {
  const confirm = createConfirm({ dialog, window });
  const authorized = async (work) => {
    if (!api.token()) throw new ApiError(401, "signed_out", "Sign in to AgentSky first.");
    return checked(work);
  };

  handle("settings:read", () => authorized(() => api.request("GET", "/settings")));
  handle("settings:save", (change) => authorized(() => api.request("PATCH", "/settings", {
    ...(change.defaultBudgetUsd === undefined ? {} : { defaultBudgetUsd: change.defaultBudgetUsd === null ? null : String(change.defaultBudgetUsd) }),
    ...(typeof change.modelImprovement === "boolean" ? { modelImprovement: change.modelImprovement } : {}),
    ...(change.emails && typeof change.emails === "object" ? { emails: Object.fromEntries(["needs_you", "done"].filter((kind) => typeof change.emails[kind] === "boolean").map((kind) => [kind, change.emails[kind]])) } : {}),
  })));

  handle("api-keys:list", () => authorized(async () => (await api.request("GET", "/api_keys")).api_keys ?? []));
  handle("api-keys:create", ({ name, access } = {}) => authorized(() => api.request("POST", "/api_keys", { name: String(name ?? "").trim().slice(0, 60), scopes: access === "read" ? ["read"] : ["read", "write"] })));
  handle("api-keys:revoke", ({ id } = {}) => authorized(() => api.request("POST", `/api_keys/${encodeURIComponent(String(id))}/revoke`, {})));
  handle("api-keys:reveal", ({ id } = {}) => authorized(() => api.request("POST", `/api_keys/${encodeURIComponent(String(id))}/reveal`, {})));
  handle("settings:workspace-slug", () => ({ slug: selectedWorkspace() }));

  handle("settings:billing", () => authorized(() => readBilling({ api })));

  const openWeb = async ({ page }, options = {}) => {
    currentScope(options);
    const url = webPage(String(page), { appBase, consoleBase });
    if (!url) throw new Error("unknown page");
    await requireExternalOpen(openOutside, url);
    return { opened: true };
  };
  handle("settings:open-web", openWeb);

  const currentScope = (options = {}) => {
    if (options.isCurrent?.() === false
      || (options.context?.bearerToken !== undefined && options.context.bearerToken !== api.token())) {
      throw new ApiError(409, "scope_changed", "Your account or workspace changed. Read this Mac's settings again.");
    }
  };

  const appearance = () => (APPEARANCES.has(store()?.read().appearance) ? store().read().appearance : "system");
  handle("settings:appearance", appearance);
  const setAppearance = ({ appearance: wanted }, options = {}) => {
    currentScope(options);
    if (!APPEARANCES.has(wanted)) throw new Error("invalid appearance");
    store().write({ appearance: wanted });
    nativeTheme.themeSource = wanted;
    onChanged({ appearance: wanted });
    return wanted;
  };
  handle("settings:set-appearance", setAppearance);

  const accent = () => (ACCENT.test(store()?.read().accent ?? "") ? store().read().accent : null);
  handle("settings:accent", accent);
  const setAccent = ({ accent: wanted }, options = {}) => {
    currentScope(options);
    if (!ACCENT.test(String(wanted))) throw new Error("invalid accent");
    store().write({ accent: wanted });
    onAccent(wanted);
    onChanged({ accent: wanted });
    return wanted;
  };
  handle("settings:set-accent", setAccent);

  const language = (options = {}) => { currentScope(options); return interfaceLanguage(store()?.read().language, systemLanguages()); };
  let languageRevision = 0;
  let languageRead = 0;
  let languagePending = 0;
  let languageWrite = Promise.resolve();
  const languageCurrent = (revision, token, generation) => revision === languageRevision && api.token() === token && authGeneration() === generation;
  // The choice is the account's, shared with agentsky.dev: a change here is
  // saved there too, and one made on the web reaches this Mac when the window
  // comes forward (refreshLanguage). The stored copy keeps the app in it
  // signed out or offline.
  const setLanguage = ({ language: wanted }, options = {}) => {
    currentScope(options);
    if (!LANGUAGES.has(wanted)) throw new Error("invalid language");
    const revision = ++languageRevision;
    const token = api.token();
    const generation = authGeneration();
    const sender = options.context ? undefined : rendererSender();
    languagePending += 1;
    const write = languageWrite.then(async () => {
      currentScope(options);
      if (!languageCurrent(revision, token, generation)) throw new ApiError(409, "scope_changed", "The language choice changed. Read Settings again.");
      if (token) {
        try {
          await api.request("PATCH", "/settings", { language: wanted }, { bearerToken: token, workspace: null, signal: AbortSignal.timeout(10_000) });
        } catch (cause) {
          currentScope(options);
          if (!languageCurrent(revision, token, generation)) throw new ApiError(409, "scope_changed", "The language choice changed. Read Settings again.");
          if (Number.isInteger(cause?.status) && cause.status >= 400 && cause.status < 500 && cause.status !== 408 && cause.status !== 499) throw new ApiError(cause.status, "language_save_failed", "Your account language could not be saved. Your previous language is unchanged on this Mac.");
          throw new ApiError(502, "language_save_unconfirmed", "Your account language save could not be confirmed. Your previous language is unchanged on this Mac.");
        }
      }
      currentScope(options);
      if (!languageCurrent(revision, token, generation)) throw new ApiError(409, "scope_changed", "The language choice changed. Read Settings again.");
      store().write({ language: wanted });
      onLanguage(wanted, sender);
      return wanted;
    }).finally(() => { languagePending -= 1; });
    languageWrite = write.catch(() => {});
    return write;
  };
  handle("settings:set-language", setLanguage);
  /** Takes up a language saved on the account since this Mac last asked and
   *  calls `onLanguage` with it when it differs from the language on screen;
   *  signed out, or with no choice on the account, nothing changes. */
  const refreshLanguage = async () => {
    const token = api.token();
    if (!token || languagePending) return null;
    const revision = languageRevision;
    const generation = authGeneration();
    const read = ++languageRead;
    const account = await api.request("GET", "/settings", undefined, { bearerToken: token, workspace: null, signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (languagePending || read !== languageRead || !languageCurrent(revision, token, generation)) return null;
    const chosen = LANGUAGES.has(account?.language) ? account.language : null;
    if (!chosen || chosen === store()?.read().language) return null;
    const shown = language();
    store().write({ language: chosen });
    if (chosen === shown) return null;
    onLanguage(chosen);
    return chosen;
  };

  handle("settings:plans", () => authorized(async () => {
    const { modelSubscriptions } = await api.request("GET", "/model-subscriptions?accounts=all");
    return (modelSubscriptions ?? []).map(planRow);
  }));
  handle("settings:plan-default", ({ provider, accountId, on }) => authorized(async () => {
    const { modelSubscription } = await api.request("PATCH", planPath(provider, accountId), { useForNewAgents: on === true });
    return planRow(modelSubscription);
  }));

  handle("routines:list", ({ cursor }) => authorized(() => api.request("GET", `/routines?limit=50${cursor ? `&cursor=${encodeURIComponent(String(cursor))}` : ""}`)));
  handle("routines:get", ({ id }) => authorized(() => api.request("GET", routinePath(id)).then((body) => body.routine)));
  handle("routines:runs", ({ id, cursor }) => authorized(() => api.request("GET", `/routine-runs?routine=${encodeURIComponent(String(id))}&limit=10${cursor ? `&cursor=${encodeURIComponent(String(cursor))}` : ""}`)));
  handle("routines:save", ({ id, fields, target }) => authorized(async () => {
    const body = routineBody(fields);
    const kept = target && id ? keptRunPlace((await api.request("GET", routinePath(id))).routine) : {};
    if (target) {
      if (target.kind === "new" && target.agentId !== undefined) {
        if (typeof target.agentId !== "string" || !target.agentId.trim() || target.agentId.length > 240) throw new Error("Choose a saved agent.");
        body.target = { ...kept, type: "new_session", agent: target.agentId.trim(), reuse_session: true };
      } else if (target.kind === "chat" || target.chatId) {
        const thread = await api.request("GET", `/threads/${encodeURIComponent(String(target.chatId))}`);
        const sessionId = thread.columns?.[0]?.sessionId;
        if (!sessionId) throw new Error("This chat has no agent any more.");
        if (target.kind === "chat") body.target = { type: "session", session_id: sessionId };
        else {
          const { session } = await api.request("GET", `/sessions/${encodeURIComponent(sessionId)}`);
          const agent = session.agent?.id ?? session.agent_id ?? session.agentId ?? (typeof session.agent === "string" ? session.agent : null);
          if (!agent) throw new Error("This chat's agent cannot start new conversations.");
          body.target = { ...kept, type: "new_session", agent, reuse_session: true };
        }
      } else {
        // No chat selected: use the first available saved agent as the target.
        const agentsList = await api.request("GET", "/agents?limit=1").catch(() => ({ agents: [] }));
        const firstAgent = agentsList.agents?.[0];
        if (!firstAgent) throw new Error("Add an agent in Library › My agents first, or pick a chat to run the automation in.");
        body.target = { ...kept, type: "new_session", agent: firstAgent.id, reuse_session: true };
      }
    }
    const saved = id ? await api.request("PATCH", routinePath(id), body) : await api.request("POST", "/routines", body);
    return saved.routine;
  }));
  handle("routines:action", ({ id, verb, input }) => authorized(async () => {
    if (!ROUTINE_VERBS.has(verb)) throw new Error("unknown action");
    if (verb === "archive" && !(await confirm({ message: "Delete automation?", detail: "Future runs will stop. Previous runs remain available.", action: "Delete" }))) return { cancelled: true };
    if (verb === "delete") {
      if (!(await confirm({ message: "Delete permanently?", detail: "The automation and its list of runs are removed. Conversations it started stay.", action: "Delete permanently" }))) return { cancelled: true };
      await api.request("DELETE", `${routinePath(id)}?permanent=true`);
      return {};
    }
    if (verb === "run" && typeof input === "string" && input.trim()) return api.request("POST", `${routinePath(id)}/run`, { input: input.trim().slice(0, 50000) });
    return api.request("POST", `${routinePath(id)}/${verb}`);
  }));

  handle("routines:agents", ({ ids }) => authorized(async () => {
    const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(String))].slice(0, 50);
    const found = await Promise.all(wanted.map((agentId) => api.request("GET", `/agents/${encodeURIComponent(agentId)}`).then(({ agent }) => ({ id: agentId, agentType: agent.agentType ?? null, name: agent.name ?? "" }), () => null)));
    return found.filter(Boolean);
  }));
  handle("routines:setting", ({ id, which, method, body }) => authorized(() => {
    const verbs = ROUTINE_SETTINGS[which];
    if (!verbs?.includes(method)) throw new Error("unknown setting");
    return api.request(method, `${routinePath(id)}/${which}`, method === "PUT" ? routineSetting(which, body) : undefined);
  }));

  handle("rules:read", () => authorized(async () => {
    const [list, hooks] = await Promise.all([api.request("GET", "/hook_rules"), api.request("GET", "/webhooks")]);
    return { ...list, webhooks: (hooks.webhooks ?? []).map(({ id, url, status }) => ({ id, url, status })) };
  }));
  handle("rules:save", ({ rules }) => authorized(() => api.request("PUT", "/hook_rules", { rules: (Array.isArray(rules) ? rules : []).slice(0, 20).map(ruleBody) })));
  handle("rules:add-webhook", ({ url }) => authorized(() => api.request("POST", "/webhooks", { url: text(url, 2000).trim(), events: RULE_EVENTS })));
  // F30: every rule of every kind, from the one rule store (/v1/rules); the platform decides who may change which.
  handle("rules:all", () => authorized(() => api.request("GET", "/rules")));
  handle("rules:update", ({ id, enabled }) => authorized(() => {
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(id) || typeof enabled !== "boolean") throw new Error("invalid rule change");
    return api.request("PATCH", `/rules/${encodeURIComponent(id)}`, { enabled });
  }));
  handle("rules:explain", ({ tool }) => authorized(() => {
    const named = text(tool, 200).trim();
    if (!named) throw new Error("name a tool or app");
    const app = /^[a-z0-9][a-z0-9_-]*$/.test(named);
    return api.request("POST", "/rules/explain", app ? { decision: "tool_call", connector_app: named, tool: named } : { decision: "tool_call", tool: named });
  }));

  handle("routines:open-run", async ({ sessionId }) => { await openOutside(linkFor("chat", { id: String(sessionId) }, appBase)); });

  handle("settings:channels",() => authorized(async () => {
    const { connections } = await api.request("GET", "/channels/connections");
    return (connections ?? [])
      .filter((connection) => (connection.status ?? "CONNECTED") === "CONNECTED")
      .map((connection) => ({ id: connection.id, platform: String(connection.platform).toUpperCase(), label: chatLabel(connection), createdAt: connection.created_at ?? null, boundTo: connection.bound_session?.label ?? null }));
  }));

  const workspace = async () => {
    const body = await api.request("GET", "/universes");
    const list = body.universes ?? [];
    const chosen = selectedWorkspace();
    const own = (chosen && list.find((universe) => universe.slug === chosen)) || list.find((universe) => universe.isDefault) || list.find((universe) => universe.isPersonal) || list[0];
    if (!own) throw new Error("Your workspace could not be loaded.");
    return { slug: own.slug, name: own.name ?? own.slug, personal: Boolean(own.isPersonal || own.isDefault) };
  };
  handle("members:list", () => authorized(async () => {
    const own = await workspace();
    const view = await api.request("GET", `${universePath(own.slug)}/members`);
    return { workspace: own, role: view.role, can: view.can, members: view.members ?? [], invites: view.invites ?? [] };
  }));
  // The platform takes fifty addresses per request, so a longer list goes in batches; a failing batch keeps the
  // links already made and names how many went through.
  handle("members:invite", ({ slug, emails, role }) => authorized(async () => {
    const wanted = [...new Set((Array.isArray(emails) ? emails : []).map((email) => String(email).trim().toLowerCase()).filter(Boolean))];
    const links = [];
    for (let start = 0; start < wanted.length; start += 50) {
      let answer;
      try {
        answer = await api.request("POST", `${universePath(slug)}/invites`, { emails: wanted.slice(start, start + 50), role: ROLES.has(role) ? role : "member", send_email: true });
      } catch (cause) {
        if (!links.length) throw cause;
        throw new Error(`${links.length} invited; the rest could not be: ${cause.message}`);
      }
      links.push(...(answer.links ?? []).map(({ email, token }) => ({ email, url: linkFor("invite", { token }, appBase), delivery: answer.delivery?.find((entry) => entry.email === email)?.status ?? "unavailable" })));
    }
    return { links, skipped: wanted.filter((email) => !links.some((link) => link.email === email)) };
  }));
  handle("members:revoke", ({ slug, inviteId }) => authorized(() => api.request("DELETE", `${universePath(slug)}/invites/${encodeURIComponent(String(inviteId))}`).then(() => null)));
  handle("members:role", ({ slug, userId, role }) => authorized(async () => {
    if (!ROLES.has(role)) throw new Error("invalid role");
    await api.request("PATCH", `${universePath(slug)}/members/${encodeURIComponent(String(userId))}`, { role });
    return null;
  }));
  handle("members:leave", ({ slug, name }) => authorized(async () => {
    if (!(await confirm({ message: `Leave ${name || "this workspace"}?`, detail: "Your threads stay, and apps you shared with it stop being shared.", action: "Leave Workspace" }))) return { left: false };
    await api.request("DELETE", `${universePath(slug)}/members/me`);
    return { left: true };
  }));
  handle("members:deletion", ({ slug }) => authorized(async () => (await api.request("GET", `/consumer/workspaces/${encodeURIComponent(String(slug))}/deletion`, undefined, { workspace: null })).preview));
  handle("members:delete-workspace", ({ slug }) => authorized(async () => (await api.request("DELETE", `/consumer/workspaces/${encodeURIComponent(String(slug))}`, undefined, { workspace: null })).deleted));
  const wallet = (slug) => `${universePath(slug)}/wallet`;
  handle("members:wallet", ({ slug }) => authorized(() => api.request("GET", wallet(slug))));
  handle("members:wallet-create", ({ slug }) => authorized(() => api.request("POST", wallet(slug)).then(() => null)));
  handle("members:wallet-fund", ({ slug, dollars }) => authorized(async () => {
    const amount = cents(dollars);
    if (!amount) throw new Error("Enter an amount in dollars, like 25 or 12.50.");
    await api.request("POST", `${wallet(slug)}/transfers`, { amount: { amount, currency: "USD" }, request_id: randomUUID() });
    return null;
  }));
  handle("members:wallet-card", ({ slug, dollars }) => authorized(async () => {
    if (!CARD_AMOUNTS.has(Number(dollars))) throw new Error("Choose one of the amounts shown.");
    await api.request("POST", `${wallet(slug)}/topups`, { amount: { amount: String(Number(dollars) * 100), currency: "USD" }, request_id: randomUUID() });
    return null;
  }));
  handle("members:wallet-limit", ({ slug, userId, dollars }) => authorized(async () => {
    const amount = String(dollars ?? "").trim() ? cents(dollars) : null;
    if (String(dollars ?? "").trim() && !amount) throw new Error("Enter a limit in dollars, or leave it empty for no limit.");
    await api.request("PUT", `${wallet(slug)}/limits/${encodeURIComponent(String(userId))}`, { monthly_limit: amount ? { amount, currency: "USD" } : null });
    return null;
  }));
  handle("members:wallet-answer", ({ slug, requestId, answer }) => authorized(async () => {
    if (answer !== "raise" && answer !== "decline") throw new Error("invalid answer");
    await api.request("POST", `${wallet(slug)}/limit-requests/${encodeURIComponent(String(requestId))}`, { answer });
    return null;
  }));
  handle("members:remove", ({ slug, userId, name }) => authorized(async () => {
    if (!(await confirm({ message: `Remove ${name || "this member"}?`, detail: "They lose access to this workspace. Their account and chats remain.", action: "Remove" }))) return { removed: false };
    await api.request("DELETE", `${universePath(slug)}/members/${encodeURIComponent(String(userId))}`);
    return { removed: true };
  }));

  const cloudWhenNeeded = () => store()?.read().cloudWhenNeeded !== false;
  handle("settings:cloud-when-needed", cloudWhenNeeded);
  const setCloudWhenNeeded = ({ on }, options = {}) => {
    currentScope(options);
    const next = on !== false;
    store().write({ cloudWhenNeeded: next });
    onChanged({ cloudWhenNeeded: next });
    return next;
  };
  handle("settings:set-cloud-when-needed", setCloudWhenNeeded);

  const macOnlyMode = () => store()?.read().macOnlyMode === true;
  handle("settings:mac-only-mode", macOnlyMode);
  const setMacOnlyMode = ({ on }, options = {}) => {
    currentScope(options);
    const next = on === true;
    store().write({ macOnlyMode: next });
    onMacOnlyMode(next);
    onChanged({ macOnlyMode: next });
    return next;
  };
  handle("settings:set-mac-only-mode", setMacOnlyMode);

  const executionMode = () => (store()?.read().executionMode === "sandbox" ? "sandbox" : "shared");
  handle("settings:execution-mode", executionMode);
  const setExecutionMode = ({ mode } = {}, options = {}) => {
    currentScope(options);
    const next = mode === "sandbox" ? "sandbox" : mode === "shared" || mode === "dedicated-vm" ? "shared" : "";
    if (!next) throw new Error("invalid execution mode");
    store().write({ executionMode: next });
    onChanged({ executionMode: next });
    return next;
  };
  handle("settings:set-execution-mode", setExecutionMode);

  const HARNESS_ID = /^[a-z0-9][a-z0-9_-]{0,40}$/;
  const agentHarness = () => {
    const id = store()?.read().agentHarness;
    return typeof id === "string" && HARNESS_ID.test(id) ? id : "echo";
  };
  handle("settings:agent-harness", agentHarness);
  const setAgentHarness = ({ id } = {}, options = {}) => {
    currentScope(options);
    if (typeof id !== "string" || !HARNESS_ID.test(id)) throw new Error("invalid harness");
    store().write({ agentHarness: id });
    onChanged({ agentHarness: id });
    return id;
  };
  handle("settings:set-agent-harness", setAgentHarness);

  return { openWeb, getLanguage: language, setLanguage, getAppearance: appearance, setAppearance, getAccent: accent, setAccent,
    getMacOnlyMode: macOnlyMode, setMacOnlyMode, getCloudWhenNeeded: cloudWhenNeeded, setCloudWhenNeeded,
    getExecutionMode: executionMode, setExecutionMode, getAgentHarness: agentHarness, setAgentHarness,
    applyAppearance: () => { nativeTheme.themeSource = appearance(); onAccent(accent()); }, workspace, refreshLanguage };
}

module.exports = { register, routineBody, planRow, webPage, interfaceLanguage };
