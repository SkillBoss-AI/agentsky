"use strict";

const { requireExternalOpen } = require("./external-browser");

const PROVIDERS = new Set(["anthropic", "openai", "cursor", "xai", "meta"]);
const RULE_KINDS = new Set(["TOOL_CALL", "SPEND_CAP", "CALL_COUNT", "CAPABILITY"]);
const HOOK_EVENTS = new Set(["pre_session_start", "session_start", "user_prompt_submit", "pre_tool_use", "post_tool_use", "stop", "session_end"]);
const { isLocalHarness } = require("../shared/local-run.cjs");

const enc = (value) => encodeURIComponent(String(value));
const provider = (value) => {
  if (!PROVIDERS.has(value)) throw new Error("unknown plan");
  return value;
};
const accountQuery = (accountId) => (typeof accountId === "string" && accountId ? `?accountId=${enc(accountId)}` : "");
const loginOptions = (workspace) => typeof workspace === "string" ? { workspace: workspace || null } : {};
const universePath = (slug) => `/universes/${enc(slug)}`;
const PLUGIN_ID = /^(app|tool|chat|bundle|skill|mcp|mac|browser|view|harness):[^\s/?#]{1,200}$/;
const PLUGIN_SOURCE = /^(app|tool|chat|bundle|skill|mcp|mac|browser|view|harness)$/;
const pluginId = (value) => {
  const id = String(value ?? "");
  if (!PLUGIN_ID.test(id)) throw new Error("unknown plugin");
  return id;
};
const pluginBody = (body, fields) => Object.fromEntries(fields.filter((field) => typeof body?.[field] === "string" && body[field]).map((field) => [field, body[field]]));

const FEE_REFUSAL = {
  not_disputable: "This can no longer be sent: it was already sent once, or the 72 hours after the task's first result have passed.",
  not_found: "This task has no agent's price of yours.",
};

/** The agent prices of one of the person's tasks, as the platform answers them for its session. */
async function taskFees(api, sessionId) {
  const { task } = await api.request("GET", `/tasks/${enc(sessionId)}?by=session`);
  return { title: task?.title ?? null, fees: Array.isArray(task?.agent_fees) ? task.agent_fees : [] };
}

/**
 * The Vendor accounts section as the web shows it: every vendor whose account
 * can be connected with a key, then any other vendor the workspace already has
 * an account at, each with its accounts. Model plans are left out; Plans lists
 * those itself.
 */
function vendorAccounts(listing) {
  const accounts = (Array.isArray(listing?.external_accounts) ? listing.external_accounts : []).filter((account) => !String(account.id).startsWith("plan:"));
  const offered = (Array.isArray(listing?.vendors) ? listing.vendors : []).filter((vendor) => vendor.credential === "key");
  const vendors = offered.map((vendor) => ({ id: vendor.id, name: vendor.name, offered: true }));
  for (const account of accounts) {
    if (!vendors.some((vendor) => vendor.id === account.vendor)) vendors.push({ id: account.vendor, name: account.vendor_name, offered: false });
  }
  return vendors.map((vendor) => ({
    ...vendor,
    accounts: accounts.filter((account) => account.vendor === vendor.id).map((account) => ({
      id: account.id,
      label: account.label,
      plan: account.plan ?? null,
      status: account.status,
      agents: Array.isArray(account.agents) ? account.agents.map((agent) => agent.name) : [],
    })),
  }));
}

/**
 * Registers the account pages that used to open the web: signing in to any
 * plan through the platform's sandboxed sign-in (the provider's page opens in
 * the browser), pasting a plan credential, renaming a plan, its usage and
 * moving its agents to credits; Import chats; workspace Policies and shared
 * hooks; the accounts connected at agent vendors; and a Market agent's price on a task and disputing it.
 */
function register({ handle, api, authorized, openOutside, confirm, workspace }) {
  const loginProviders = new Map();
  const loginPath = (loginId) => {
    const name = loginProviders.get(String(loginId));
    if (!name) throw new Error("This sign-in has ended. Start it again.");
    return `/model-subscriptions/${enc(name)}/logins/${enc(loginId)}`;
  };
  handle("plans:begin", ({ provider: name, accountId, label, workspace: loginWorkspace }) => authorized(async () => {
    const chosen = provider(name);
    const { login } = await api.request("POST", `/model-subscriptions/${enc(chosen)}/logins`, {
      ...(typeof accountId === "string" ? { accountId } : {}),
      ...(typeof label === "string" && label ? { label: label.slice(0, 60) } : {}),
    }, loginOptions(loginWorkspace));
    if (typeof login?.loginId === "string") loginProviders.set(login.loginId, chosen);
    return login;
  }));
  handle("plans:poll", ({ loginId, workspace: loginWorkspace }) => authorized(async () => (await api.request("GET", loginPath(loginId), undefined, loginOptions(loginWorkspace))).login));
  handle("plans:code", ({ loginId, code, workspace: loginWorkspace }) => authorized(async () => {
    await api.request("POST", `${loginPath(loginId)}/code`, { code: String(code ?? "") }, loginOptions(loginWorkspace));
    return { submitted: true };
  }));
  handle("plans:abandon", ({ loginId, workspace: loginWorkspace }) => authorized(async () => {
    await api.request("DELETE", loginPath(loginId), undefined, loginOptions(loginWorkspace));
    loginProviders.delete(String(loginId));
    return { cancelled: true };
  }));
  handle("plans:open-page", async ({ url }) => {
    const parsed = new URL(String(url));
    if (parsed.protocol !== "https:") throw new Error("not a sign-in page");
    await requireExternalOpen(openOutside, parsed.href);
  });
  handle("plans:paste", ({ provider: name, credential, accountId }) => authorized(async () => {
    if (typeof credential !== "string" || !credential.trim() || credential.length > 100_000) throw new Error("Paste the token, key or sign-in file this provider gave you.");
    const body = { credential };
    const answer = accountId === "new" || !accountId
      ? await api.request("POST", "/model-subscriptions", { provider: provider(name), ...body })
      : await api.request("PUT", `/model-subscriptions/${enc(provider(name))}${accountQuery(accountId)}`, body);
    return { label: answer.modelSubscription?.label ?? "" };
  }));
  handle("plans:rename", ({ provider: name, accountId, label }) => authorized(async () => {
    const value = String(label ?? "").trim();
    if (!value || value.length > 60) throw new Error("Account names must be 1 to 60 characters.");
    await api.request("PATCH", `/model-subscriptions/${enc(provider(name))}${accountQuery(accountId)}`, { label: value });
    return null;
  }));
  handle("plans:remove", ({ provider: name, accountId }) => authorized(async () => {
    const { affectedAgents } = await api.request("DELETE", `/model-subscriptions/${enc(provider(name))}${accountQuery(accountId)}`);
    return { affectedAgents: Array.isArray(affectedAgents) ? affectedAgents.length : 0 };
  }));
  handle("plans:usage", ({ provider: name, accountId, revision }) => authorized(async () => {
    const query = new URLSearchParams({ ...(accountId ? { accountId: String(accountId) } : {}), ...(revision ? { revision: String(revision) } : {}) });
    return (await api.request("GET", `/model-subscriptions/${enc(provider(name))}/usage${query.size ? `?${query}` : ""}`)).usage;
  }));
  handle("plans:to-credits", ({ provider: name, accountId }) => authorized(() => api.request("POST", `/model-subscriptions/${enc(provider(name))}/switch-to-credits${accountQuery(accountId)}`)));

  handle("imports:list", () => authorized(async () => (await api.request("GET", "/imports")).imports ?? []));
  handle("imports:mint", ({ harness }) => authorized(() => api.request("POST", "/imports", { harness: isLocalHarness(harness) ? harness : "claude_code" })));
  handle("imports:status", ({ id }) => authorized(() => api.request("GET", `/imports/${enc(id)}`)));
  handle("imports:discard", ({ id }) => authorized(async () => {
    if (!(await confirm({ message: "Permanently discard this imported conversation?", detail: "It cannot be continued afterwards.", action: "Discard Permanently" }))) return { discarded: false };
    await api.request("DELETE", `/imports/${enc(id)}`);
    return { discarded: true };
  }));

  handle("plugins:catalog", ({ view = "yours", q = "", use = null, cursor = null, agentId = null, sessionId = null, source = null } = {}) => authorized(() => {
    const query = new URLSearchParams({
      view: view === "discover" ? "discover" : "yours", ...(q ? { q: String(q) } : {}), ...(use ? { use: String(use) } : {}), ...(cursor ? { cursor: String(cursor) } : {}),
      ...(source && PLUGIN_SOURCE.test(String(source)) ? { source: String(source) } : {}),
      ...(agentId ? { agent_id: String(agentId) } : {}), ...(sessionId ? { session_id: String(sessionId) } : {}),
    });
    return api.request("GET", `/plugins?${query}`);
  }));
  handle("plugins:keys", () => authorized(async () => {
    const [listing, current] = await Promise.all([api.request("GET", "/api_keys"), workspace()]);
    return { workspace: current.slug, keys: (listing.api_keys ?? []).filter(key => key.status === "active").map(key => ({ id: key.id, name: key.name })) };
  }));
  // S1: what agents may do with a plugin and each of its tools (allow, ask, deny), and the workspace's setting for one.
  handle("plugins:permissions", ({ id, tools }) => authorized(async () => {
    const query = new URLSearchParams({ plugin: pluginId(id), ...(Array.isArray(tools) && tools.length ? { tools: tools.slice(0, 200).map(String).join(",") } : {}) });
    return api.request("GET", `/permissions?${query}`);
  }));
  handle("plugins:set-permission", ({ target, permission, ruleId }) => authorized(async () => {
    if (typeof target !== "string" || !/^plugin:[A-Za-z0-9_.:@/-]{1,200}$/.test(target) || !["allow", "ask", "deny"].includes(permission)) throw new Error("That is not a setting.");
    if (typeof ruleId === "string" && ruleId) return api.request("PATCH", `/rules/${enc(ruleId)}`, { config: { target, permission } });
    return api.request("POST", "/rules", { kind: "permission", scope: { type: "workspace" }, config: { target, permission } });
  }));
  handle("plugins:revisions", ({ id }) => authorized(async () => api.request("GET", `/plugins/${enc(pluginId(id))}/revisions`)));
  handle("plugins:call", ({ id, body, requestId }) => authorized(async () => {
    const target = pluginId(id);
    if (!target.startsWith("bundle:") || typeof requestId !== "string" || !requestId || requestId.length > 256) throw new Error("Name a plugin view action and request id.");
    const input = body?.input;
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length > 16
      || Object.values(input).some(value => typeof value !== "string" || value.length > 4000)) throw new Error("Plugin action input must contain bounded text fields.");
    return api.request("POST", `/plugins/${enc(target)}/call`, {
      ...pluginBody(body, ["operation_id", "revision_id", "view_id", "action_id", "session_id"]), input,
    }, { idempotencyKey: requestId });
  }));
  // F65: one authorized read for a scripted view; the platform checks the pack, the view and the Session again.
  handle("plugins:view-read", ({ id, viewId, sessionId, capability }) => authorized(async () => {
    const target = pluginId(id);
    if (!target.startsWith("bundle:") || typeof viewId !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(viewId)
      || typeof sessionId !== "string" || !sessionId || sessionId.length > 200 || !["session.read", "session.events.read"].includes(capability)) throw new Error("Name a scripted view read.");
    return (await api.request("POST", `/plugins/${enc(target)}/views/${enc(viewId)}/read`, { session_id: sessionId, capability })).value;
  }));
  handle("plugins:detail", ({ id }) => authorized(async () => api.request("GET", `/plugins/${enc(pluginId(id))}`)));
  handle("plugins:set-purpose", ({ id, connectionId, whenToUse } = {}) => authorized(async () => {
    const parsed = pluginId(id);
    if (!parsed.startsWith("app:") || typeof connectionId !== "string" || !connectionId || (whenToUse !== null && typeof whenToUse !== "string") || (typeof whenToUse === "string" && whenToUse.length > 500)) throw new Error("That did not work. Try again.");
    return api.request("PATCH", `/plugins/${enc(parsed)}`, { connection_id: connectionId, when_to_use: whenToUse?.trim() || null });
  }));
  handle("plugins:add", ({ id, body = {} } = {}) => authorized(async () => api.request("POST", `/plugins/${enc(pluginId(id))}/add`, pluginBody(body, ["success_url", "error_url", "return_to", "source", "agent_id", "session_id", "label", "app", "connection_id"]))));
  handle("plugins:create", ({ body = {} } = {}) => authorized(async () => {
    const custom = typeof body?.mcp_url === "string" && body.mcp_url ? { ...pluginBody(body, ["mcp_url", "name", "note", "token", "agent_id"]), ...(body.skip_check === true ? { skip_check: true } : {}) } : pluginBody(body, ["source"]);
    if (!custom.mcp_url && !custom.source) throw new Error("Paste a GitHub repository or an MCP server address.");
    return api.request("POST", "/plugins", custom);
  }));
  handle("plugins:update", ({ id, body = {} } = {}) => authorized(async () => {
    const parsed = pluginId(id);
    // A pre-installed plugin's (or a plugin pack's) workspace switch: PATCH /plugins/{id} {enabled}.
    if (typeof body?.enabled === "boolean" && Object.keys(body).length === 1) return api.request("PATCH", `/plugins/${enc(parsed)}`, { enabled: body.enabled });
    if (parsed.startsWith("bundle:")) return api.request("PATCH", `/plugins/${enc(parsed)}`, {
      ...pluginBody(body, ["rollback_revision", "expected_revision"]),
      ...(body.expected_revision === null ? { expected_revision: null } : {}),
    });
    if (!parsed.startsWith("mcp:")) throw new Error("That did not work. Try again.");
    return api.request("PATCH", `/plugins/${enc(parsed)}`, { ...pluginBody(body, ["name", "token"]), ...(body.note === null || typeof body.note === "string" ? { note: body.note || null } : {}), ...(body.skip_check === true ? { skip_check: true } : {}) });
  }));
  handle("plugins:remove", ({ id, connectionId = null, disconnect = false, allAgents = false, uninstall = false } = {}) => authorized(async () => {
    const params = new URLSearchParams({ ...(connectionId ? { connection_id: String(connectionId) } : {}), ...(disconnect === true ? { disconnect: "true" } : {}), ...(allAgents === true ? { all_agents: "true" } : {}), ...(uninstall === true ? { uninstall: "true" } : {}) });
    const query = params.size ? `?${params}` : "";
    return api.request("DELETE", `/plugins/${enc(pluginId(id))}${query}`);
  }));
  handle("plugins:off", ({ id, agentId = null, sessionId = null, off } = {}) => authorized(async () => {
    if (Boolean(agentId) === Boolean(sessionId)) throw new Error("Name one agent or one chat.");
    return api.request("PUT", `/plugins/${enc(pluginId(id))}/off`, { ...(agentId ? { agent_id: String(agentId) } : { session_id: String(sessionId) }), off: off === true });
  }));
  handle("plugins:share", ({ id, workspace: slug, apiKey = null, connectionId = null } = {}) => authorized(async () => api.request("POST", `/plugins/${enc(pluginId(id))}/share`, {
    workspace: String(slug ?? ""), ...(apiKey ? { api_key: String(apiKey) } : {}), ...(connectionId ? { connection_id: String(connectionId) } : {}),
  })));
  handle("plugins:unshare", ({ id, workspace: slug, apiKey = null, connectionId = null } = {}) => authorized(async () => {
    const query = new URLSearchParams({ workspace: String(slug ?? ""), ...(apiKey ? { api_key: String(apiKey) } : {}), ...(connectionId ? { connection_id: String(connectionId) } : {}) });
    return api.request("DELETE", `/plugins/${enc(pluginId(id))}/share?${query}`);
  }));
  handle("plugins:answer", ({ id, agentId = null, sessionId = null, connectionId = null } = {}) => authorized(async () => api.request("PUT", `/plugins/${enc(pluginId(id))}/answer`, {
    ...(agentId ? { agent_id: String(agentId) } : {}), ...(sessionId ? { session_id: String(sessionId) } : {}), ...(connectionId ? { connection_id: String(connectionId) } : {}),
  })));

  handle("policies:read", () => authorized(async () => {
    const own = await workspace();
    const [{ rules }, { hooks }, members] = await Promise.all([
      api.request("GET", `${universePath(own.slug)}/policies`),
      api.request("GET", `${universePath(own.slug)}/hooks`),
      api.request("GET", `${universePath(own.slug)}/members`).catch(() => ({ role: null })),
    ]);
    return { workspace: own, owner: members.role === "owner", rules: rules ?? [], hooks: hooks ?? [] };
  }));
  handle("policies:add-rule", ({ slug, kind, name, config }) => authorized(async () => {
    if (!RULE_KINDS.has(kind)) throw new Error("unknown rule type");
    const value = String(name ?? "").trim();
    if (!value) throw new Error("Name is required.");
    return (await api.request("POST", `${universePath(slug)}/policies`, { kind, name: value.slice(0, 200), enabled: true, position: 0, config: config && typeof config === "object" ? config : {} })).rule;
  }));
  handle("policies:set-rule", ({ slug, id, enabled }) => authorized(async () => (await api.request("PATCH", `${universePath(slug)}/policies/${enc(id)}`, { enabled: enabled === true })).rule));
  handle("policies:remove-rule", ({ slug, id, name }) => authorized(async () => {
    if (!(await confirm({ message: name ? "Delete “{name}”?" : "Delete this rule?", values: { name }, detail: "It stops applying to this workspace's sessions.", action: "Delete" }))) return { removed: false };
    await api.request("DELETE", `${universePath(slug)}/policies/${enc(id)}`);
    return { removed: true };
  }));
  handle("policies:save-hooks", ({ slug, hooks }) => authorized(async () => {
    const list = (Array.isArray(hooks) ? hooks : []).map((hook) => ({ event: String(hook?.event), command: String(hook?.command ?? "").trim() }));
    if (list.some((hook) => !HOOK_EVENTS.has(hook.event) || !hook.command)) throw new Error("Each hook needs an event and a command.");
    return (await api.request("PUT", `${universePath(slug)}/hooks`, { hooks: list })).hooks;
  }));

  handle("sign-ins:list", () => authorized(async () => {
    try {
      return await api.request("GET", "/account_links");
    } catch (error) {
      if (error?.status === 404) return null;
      throw error;
    }
  }));
  handle("sign-ins:link", () => authorized(async () => {
    const { url } = await api.request("POST", "/account_links");
    const parsed = new URL(String(url));
    if (parsed.protocol !== "https:") throw new Error("not a sign-in page");
    await requireExternalOpen(openOutside, parsed.href);
    return { opened: true };
  }));
  handle("vendors:list", () => authorized(async () => vendorAccounts(await api.request("GET", "/external_accounts"))));
  handle("vendors:connect", ({ vendor, key }) => authorized(async () => {
    const credential = typeof key === "string" ? key.trim() : "";
    if (typeof vendor !== "string" || !vendor || !credential || credential.length > 10_000) throw new Error("Paste the account key.");
    const { external_account: account } = await api.request("POST", "/external_accounts", { vendor, credential });
    return { vendorName: account?.vendor_name ?? vendor };
  }));
  handle("vendors:disconnect", ({ id }) => authorized(async () => {
    if (typeof id !== "string" || !id || id.startsWith("plan:")) throw new Error("Unknown account.");
    await api.request("DELETE", `/external_accounts/${enc(id)}`);
    return null;
  }));

  handle("fees:read", ({ sessionId, handle: agent }) => authorized(async () => {
    const { title, fees } = await taskFees(api, sessionId);
    return { title, fees: agent ? fees.filter((fee) => fee.handle === agent) : fees };
  }));
  handle("fees:dispute", ({ sessionId, feeSessionId, reason }) => authorized(async () => {
    const text = String(reason ?? "").trim();
    if (!text || text.length > 1000) throw new Error("Say what was not completed, in up to 1000 characters.");
    try {
      await api.request("POST", `/tasks/${enc(sessionId)}/agent-fee/dispute`, { reason: text, ...(feeSessionId ? { session_id: String(feeSessionId) } : {}) });
    } catch (error) {
      const words = FEE_REFUSAL[error?.code] ?? (error?.status === 404 ? FEE_REFUSAL.not_found : null);
      if (words) throw new Error(words);
      throw error;
    }
    return taskFees(api, sessionId);
  }));
}

module.exports = { register, vendorAccounts };
