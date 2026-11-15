"use strict";

const { ApiError } = require("./api");
const { withoutAppContext } = require("./app-context");
const BROWSER_LOGINS_COPY = require("./web-browser-logins.json");
const { LiveBrowserStreams } = require("./live-browser-streams");

const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** What the platform's validate reports for an MCP sign-in: it works (and was renewed), it is dead, or the sign-in server could not be reached. */
const VALIDATION_RESULTS = new Set(["valid", "invalid", "unknown"]);
const USAGE_SESSIONS = 12;

const id = (value) => encodeURIComponent(String(value));
const vaultPath = (vault) => `/vaults/${id(vault)}`;
const secretPath = (vault, secret) => `${vaultPath(vault)}/secrets/${id(secret)}`;
const listingPath = (handle) => `/catalog/listings/${id(handle)}`;
const BROWSER_CHOICE = /^(mine|fresh|user:[A-Za-z0-9_-]{1,128})$/;
const SHARE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const SITE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const SITE = /^[a-z0-9.-]{1,253}$/;
const LIVE_BROWSER_ACTIONS = new Set(["request", "release", "grant", "take", "cancel", "renew"]);

/** A signed-in site as Settings and the Browser tab show it. */
function browserSiteRow(site) {
  return {
    ...(typeof site.site_id === "string" ? { id: site.site_id } : {}),
    site: String(site.site),
    status: site.status === "removing" ? "removing" : site.status === "needs_signin" ? "needs_signin" : "ready",
    signedInBy: site.signed_in_by?.name || site.signed_in_by?.email || null,
    signedInAt: site.signed_in_at ?? null,
    lastUsedAt: site.last_used_at ?? null,
    ...(site.shareable === false ? { shareable: false } : {}),
  };
}

function browserSitePath(site, siteId) {
  if (!(siteId === undefined ? SITE.test(String(site)) : typeof siteId === "string" && SITE_ID.test(siteId))) throw refuse("invalid_site", "Unknown site.");
  return `/browser_profiles/mine/sites/${id(siteId ?? site)}${siteId ? "?by=id" : ""}`;
}

function browserPerson(person) {
  return { id: String(person?.id ?? ""), name: person?.name || person?.email || "Someone" };
}

/** One of my browser's shares as Settings lists it: who (null = everyone in the workspace) and which sites (null = every site). */
function browserShareRow(share) {
  return { id: String(share.id), grantee: share.grantee?.type === "member" ? browserPerson(share.grantee.user) : null, sites: Array.isArray(share.sites) ? share.sites.map(String) : null };
}

function refuse(code, message) {
  return Object.assign(new Error(message), { code });
}

/** A vault secret as Settings lists it: what it is called and when it changed, never its value. */
function secretRow(secret) {
  return {
    id: String(secret.id),
    name: secret.display_name ?? "",
    kind: secret.auth_type ?? "",
    variable: secret.secret_name ?? null,
    hosts: Array.isArray(secret.allowed_hosts) && secret.allowed_hosts.every((host) => typeof host === "string") ? secret.allowed_hosts : null,
    server: secret.mcp_server_url ?? null,
    status: secret.status ?? "",
    updatedAt: secret.updated_at ?? secret.created_at ?? null,
  };
}

/** What the Add Secret form sends, as the platform's vault API takes it. */
function secretBody({ name, variable, value, hosts } = {}) {
  const secretName = String(variable ?? "").trim();
  if (!SECRET_NAME.test(secretName)) throw refuse("invalid_name", "The variable name can hold letters, digits and underscores, and cannot start with a digit.");
  if (typeof value !== "string" || !value) throw refuse("invalid_value", "Enter the secret's value.");
  return {
    display_name: String(name ?? "").trim().slice(0, 128) || secretName,
    auth: { type: "environment_variable", secret_name: secretName, value, allowed_hosts: hostList(hosts) },
  };
}

/** The fields an edit may change; a blank value keeps the stored one. */
function secretChange({ name, value, hosts } = {}) {
  const change = {};
  if (typeof name === "string" && name.trim()) change.display_name = name.trim().slice(0, 128);
  if (typeof value === "string" && value) change.value = value;
  if (hosts !== undefined) change.allowed_hosts = hostList(hosts);
  if (Object.keys(change).length === 0) throw refuse("nothing_to_change", "Nothing was changed.");
  return change;
}

function hostList(hosts) {
  return String(hosts ?? "").split(/[\s,]+/).map((host) => host.trim()).filter(Boolean).slice(0, 64);
}

const chatTitle = (thread) => (/^Playground \d+$/.test(thread.title ?? "") && thread.openerText ? withoutAppContext(thread.openerText).split("\n")[0].trim().slice(0, 80) : thread.title) || "New chat";
const cents = (usd) => Math.round((Number(usd) || 0) * 100) / 100;

/** One chat's spend as Settings shows it, from the platform's usage for its session. */
function usageRow(thread, usage) {
  const totals = usage?.totals ?? {};
  return {
    chatId: thread.id,
    title: thread.title,
    sessionId: thread.sessionId,
    billedUsd: cents(totals.billedCostUsd),
    listUsd: cents(totals.listCostUsd),
    turns: Number(totals.turns) || 0,
    inputTokens: Number(totals.inputTokens) || 0,
    outputTokens: Number(totals.outputTokens) || 0,
    onPlan: totals.coveredBy === "subscription",
    lastAt: usage?.entries?.at?.(-1)?.at ?? thread.updatedAt ?? null,
  };
}

function hostingError(error, fallback) {
  return refuse(error.code ?? "hosting_failed", error.code === "invalid_request" ? "Enter an https address on the public internet, without a user name or password in it."
    : error.status === 404 ? "Running an agent on your own server is not available for this listing."
    : error.status === 503 ? "Running an agent on your own server is not available yet." : fallback);
}

/**
 * Registers what Settings → Vaults, Settings → Billing's usage, and a maker's
 * own Market listing ask the main process for. Each is the public API call the
 * web's page makes for the same person. `confirm` shows a native question.
 */
function register({ handle, api, authorized: checked, confirm, importChromeLogin, openSignIn = null }) {
  const authorized = async (work) => {
    if (!api.token()) throw new ApiError(401, "signed_out", "Sign in to AgentSky first.");
    return checked(work);
  };

  handle("vaults:list", () => authorized(async () => {
    const context = { workspace: api.universe("/vaults"), bearerToken: api.token() };
    const { vaults } = await api.request("GET", "/vaults", undefined, context);
    return Promise.all((vaults ?? []).map(async (vault) => {
      const { secrets } = await api.request("GET", `${vaultPath(vault.id)}/secrets`, undefined, context);
      return { id: String(vault.id), name: vault.display_name ?? "", secrets: (secrets ?? []).map(secretRow) };
    }));
  }));
  handle("vaults:create", ({ name }) => authorized(async () => {
    const { vault } = await api.request("POST", "/vaults", { display_name: String(name ?? "").trim().slice(0, 128) });
    return { id: String(vault.id), name: vault.display_name ?? "", secrets: [] };
  }));
  handle("vaults:remove", ({ vaultId, name }) => authorized(async () => {
    const context = { workspace: api.universe("/vaults"), bearerToken: api.token() };
    if (!(await confirm({ message: "Delete the vault “{name}”?", values: { name }, detail: "Its secrets are deleted with it. Agents that use them stop being able to.", action: "Delete" }))) return { removed: false };
    if (api.token() !== context.bearerToken || api.universe("/vaults") !== context.workspace) throw refuse("context_changed", "Your workspace or sign-in changed. Open Vaults again before deleting a vault.");
    await api.request("DELETE", vaultPath(vaultId), undefined, context);
    return { removed: true };
  }));
  handle("vaults:add-secret", ({ vaultId, ...fields }) => authorized(async () => secretRow((await api.request("POST", `${vaultPath(vaultId)}/secrets`, secretBody(fields))).secret)));
  handle("vaults:edit-secret", ({ vaultId, secretId, ...fields }) => authorized(async () => secretRow((await api.request("PATCH", secretPath(vaultId, secretId), secretChange(fields))).secret)));
  handle("vaults:validate-secret", ({ vaultId, secretId }) => authorized(async () => {
    const answer = await api.request("POST", `${secretPath(vaultId, secretId)}/validate`);
    return { result: VALIDATION_RESULTS.has(answer?.result) ? answer.result : "unknown", detail: typeof answer?.detail === "string" ? answer.detail : null, secret: answer?.secret ? secretRow(answer.secret) : null };
  }));
  handle("vaults:remove-secret", ({ vaultId, secretId, name }) => authorized(async () => {
    const context = { workspace: api.universe("/vaults"), bearerToken: api.token() };
    if (!(await confirm({ message: "Delete “{name}”?", values: { name }, detail: "Agents that use this secret stop being able to. This cannot be undone.", action: "Delete" }))) return { removed: false };
    if (api.token() !== context.bearerToken || api.universe("/vaults") !== context.workspace) throw refuse("context_changed", "Your workspace or sign-in changed. Open Vaults again before deleting a secret.");
    await api.request("DELETE", secretPath(vaultId, secretId), undefined, context);
    return { removed: true };
  }));

  handle("browserLogins:importFromChrome", () => authorized(() => importChromeLogin(confirm)));

  handle("browserLogins:list", () => authorized(async () => {
    const { data } = await api.request("GET", "/browser_profiles");
    return (data ?? []).filter((profile) => profile.scope === "mine" || profile.scope === "shared").map((profile) => ({
      scope: profile.scope,
      ...(profile.owner ? { owner: browserPerson(profile.owner) } : {}),
      sites: (profile.sites ?? []).map(browserSiteRow),
      ...(Array.isArray(profile.shares) ? { shares: profile.shares.map(browserShareRow) } : {}),
    }));
  }));
  handle("browserLogins:remove", ({ site, siteId }) => authorized(async () => {
    const path = browserSitePath(site, siteId);
    const workspace = api.universe("/browser_profiles");
    const actor = api.token();
    if (!(await confirm({ message: BROWSER_LOGINS_COPY.confirmSignOut.title, values: { site }, detail: BROWSER_LOGINS_COPY.confirmSignOut.detail, action: BROWSER_LOGINS_COPY.confirmSignOut.action }))) return { removed: false };
    if (api.token() !== actor) throw refuse("context_changed", "Your sign-in changed. Open Browser logins again before signing out of a site.");
    await api.request("DELETE", path, undefined, { workspace });
    return { removed: true };
  }));
  handle("browserLogins:share", ({ userId, sites }) => authorized(async () => {
    if (userId !== undefined && !(typeof userId === "string" && SHARE_ID.test(userId))) throw refuse("invalid_person", "Unknown person.");
    if (sites != null && !(Array.isArray(sites) && sites.every((site) => SITE.test(String(site))))) throw refuse("invalid_site", "Unknown site.");
    const { share } = await api.request("POST", "/browser_profiles/mine/shares", { grantee: userId ? { user_id: userId } : "workspace", sites: sites?.length ? sites : null });
    return browserShareRow(share);
  }));
  handle("browserLogins:targets", () => authorized(async () => {
    const slug = api.universe("/browser_profiles");
    const [{ universes }, me] = await Promise.all([api.request("GET", "/universes"), api.request("GET", "/whoami")]);
    const selected = (universes ?? []).find((universe) => universe.slug === slug);
    if (!selected || selected.isPersonal || selected.isDefault) return null;
    const { members } = await api.request("GET", `/universes/${id(selected.slug)}/members`);
    return {
      workspace: selected.name ?? selected.slug,
      members: (members ?? []).filter((member) => member.user_id && member.user_id !== me?.user?.id).map((member) => browserPerson({ id: member.user_id, name: member.name, email: member.email })),
    };
  }));
  handle("browserLogins:unshare", ({ shareId }) => authorized(async () => {
    if (!(typeof shareId === "string" && SHARE_ID.test(shareId))) throw refuse("invalid_share", "Unknown share.");
    await api.request("DELETE", `/browser_profiles/mine/shares/${id(shareId)}`);
    return { stopped: true };
  }));
  handle("browserLogins:session", ({ sessionId }) => authorized(async () => {
    const { session } = await api.request("GET", `/sessions/${id(sessionId)}?include=browser_logins`);
    const choice = BROWSER_CHOICE.test(String(session?.browserProfile ?? "")) ? session.browserProfile : "mine";
    return {
      choice,
      savedAt: session?.browserLoginsSavedAt ?? null,
      blocked: typeof session?.browserLoginsBlocked === "string" ? session.browserLoginsBlocked : null,
      host: session?.localMirror ? { kind: "mac", owner: session.localMirror.owner ?? null } : { kind: "cloud" },
      ...(session?.browserLoginsShared ? { delegated: { name: session.browserLoginsShared.owner?.name ?? null } } : {}),
    };
  }));
  // "Sign in again" for a site whose login lapsed: open it in this chat's browser, where the person signs in and the
  // login is saved as usual. Answers whether it opened now or opens at the chat's next start.
  handle("browserLogins:signInAgain", ({ sessionId, site }) => authorized(async () => {
    if (!(typeof site === "string" && SITE.test(site) && site.includes(".") && !site.startsWith(".") && !site.endsWith("."))) throw refuse("invalid_site", "Unknown site.");
    const answer = await api.request("POST", `/sessions/${id(sessionId)}/browser-tabs`, { urls: [`https://${site}/`] });
    return { state: Array.isArray(answer?.opened) && answer.opened.length ? "opened" : "pending" };
  }));
  // Settings' "Sign in again": no chat here, so the site opens in a window of this Mac's own browser, whose sign-ins
  // are saved to the person's browser as in the chat panel.
  handle("browserLogins:signInHere", ({ site }) => authorized(async () => {
    if (!(typeof site === "string" && SITE.test(site) && site.includes(".") && !site.startsWith(".") && !site.endsWith("."))) throw refuse("invalid_site", "Unknown site.");
    if (!openSignIn) throw refuse("unavailable", "This Mac cannot open a sign-in window right now.");
    return openSignIn(site);
  }));
  handle("browserLogins:choose", ({ sessionId, choice }) => authorized(async () => {
    if (!BROWSER_CHOICE.test(String(choice))) throw refuse("invalid_choice", "Unknown browser.");
    const { session } = await api.request("PATCH", `/sessions/${id(sessionId)}`, { browserProfile: choice });
    return { choice: BROWSER_CHOICE.test(String(session?.browserProfile ?? "")) ? session.browserProfile : choice };
  }));

  const liveBrowserPath = (sessionId) => `/sessions/${id(sessionId)}/live-browser`;
  const liveBrowserStreams = new LiveBrowserStreams();
  handle("liveBrowser:state", ({ sessionId, observe }) => authorized(async () => {
    try {
      return await api.request("GET", `${liveBrowserPath(sessionId)}${observe ? "?observe=1" : ""}`, undefined, { headers: { "cache-control": "no-cache" } });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return { share: null, can_start: false, unavailable: true };
      throw error;
    }
  }));
  handle("liveBrowser:start", ({ sessionId }) => authorized(() => api.request("POST", liveBrowserPath(sessionId))));
  handle("liveBrowser:stop", ({ sessionId }) => authorized(() => api.request("DELETE", liveBrowserPath(sessionId))));
  handle("liveBrowser:control", ({ sessionId, action, userId }) => authorized(async () => {
    if (!LIVE_BROWSER_ACTIONS.has(action)) throw refuse("invalid_action", "Unknown action.");
    if (userId !== undefined && !(typeof userId === "string" && SHARE_ID.test(userId))) throw refuse("invalid_person", "Unknown person.");
    return api.request("POST", `${liveBrowserPath(sessionId)}/control`, { action, ...(userId ? { user_id: userId } : {}) });
  }));
  handle("liveBrowser:open", ({ sessionId, streamId }, event) => authorized(async () => {
    const ticket = await api.request("POST", `${liveBrowserPath(sessionId)}/ticket`);
    liveBrowserStreams.open(streamId, ticket.stream_url, event.sender);
    return { password: ticket.vnc_password };
  }));
  const takeoverPath = (sessionId) => `/sessions/${id(sessionId)}/takeover-stream`;
  handle("liveBrowser:takeOver", ({ sessionId }) => authorized(() => api.request("POST", `/sessions/${id(sessionId)}/browser/take-over`, {})));
  handle("liveBrowser:handBack", ({ sessionId }) => authorized(() => api.request("POST", `/sessions/${id(sessionId)}/browser/hand-back`, {})));
  handle("liveBrowser:takeoverHeld", ({ sessionId }) => authorized(async () => {
    try {
      const ticket = await api.request("POST", `${takeoverPath(sessionId)}/ticket`);
      return { held: ticket?.held === true };
    } catch (error) {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) return { held: false };
      throw error;
    }
  }));
  handle("liveBrowser:openTakeover", ({ sessionId, streamId }, event) => authorized(async () => {
    const ticket = await api.request("POST", `${takeoverPath(sessionId)}/ticket`);
    if (ticket?.held !== true) throw refuse("not_holder", "You are not holding the agent's browser.");
    liveBrowserStreams.open(streamId, ticket.stream_url, event.sender);
    return { password: ticket.vnc_password, site: ticket.site ?? null };
  }));
  handle("liveBrowser:send", ({ streamId, bytes }) => liveBrowserStreams.write(streamId, bytes));
  handle("liveBrowser:close", ({ streamId }) => liveBrowserStreams.close(streamId));

  handle("usage:chats", () => authorized(async () => {
    const { threads } = await api.request("GET", `/threads?limit=${USAGE_SESSIONS * 2}&scope=all_workspaces`, undefined, { workspace: null });
    const recent = (threads ?? []).filter((thread) => !thread.deleting).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, USAGE_SESSIONS);
    const rows = [];
    for (const thread of recent) {
      const detail = await api.request("GET", `/threads/${id(thread.id)}`).catch(() => null);
      for (const column of detail?.columns ?? []) {
        const usage = await api.request("GET", `/sessions/${id(column.sessionId)}/usage?limit=50`).catch(() => null);
        if (usage) rows.push(usageRow({ id: thread.id, title: chatTitle(thread), sessionId: column.sessionId, updatedAt: thread.updatedAt }, usage));
      }
    }
    return { chats: rows, totalUsd: cents(rows.reduce((sum, row) => sum + row.billedUsd, 0)), limit: USAGE_SESSIONS };
  }));

  handle("listing:hosting", ({ handle: name }) => authorized(async () => {
    try { return await api.request("GET", `${listingPath(name)}/hosting`); }
    catch (error) { if (error.status === 404 || error.status === 503) return null; throw error; }
  }));
  handle("listing:set-hosting", ({ handle: name, endpointUrl }) => authorized(async () => {
    const address = typeof endpointUrl === "string" ? endpointUrl.trim() : "";
    if (!address || address.length > 2000) throw refuse("invalid_request", "Enter your server's address.");
    try { return await api.request("PUT", `${listingPath(name)}/hosting`, { endpoint_url: address }); }
    catch (error) { throw hostingError(error, "The address could not be saved."); }
  }));
  handle("listing:replace-hosting-key", ({ handle: name }) => authorized(async () => {
    try { return await api.request("POST", `${listingPath(name)}/hosting/secret`, {}); }
    catch (error) { throw refuse(error.code ?? "hosting_failed", error.status === 404 ? "This listing does not run on your own server." : "The secret could not be replaced."); }
  }));
  handle("listing:sandbox-hosting", ({ handle: name }) => authorized(async () => {
    try { return await api.request("DELETE", `${listingPath(name)}/hosting`); }
    catch (error) { throw hostingError(error, "This could not be changed."); }
  }));

  handle("listing:notices", ({ handle: name }) => authorized(async () => {
    const body = await api.request("GET", `/seller/notices?handle=${id(name)}`);
    return (body.data ?? []).map(({ id, kind, title, text, created_at }) => ({ id, kind, title, text, created_at }));
  }));

  handle("listing:state", ({ handle: name }) => authorized(async () => {
    const [submission, conformance, earnings] = await Promise.all([
      api.request("GET", `${listingPath(name)}/submission`).catch((error) => ({ error: error.message })),
      api.request("GET", `${listingPath(name)}/conformance`).then((body) => body.run ?? null, () => null),
      api.request("GET", "/seller/earnings").catch(() => null),
    ]);
    const mine = earnings?.listings?.find((entry) => entry.handle === name) ?? null;
    return { submission, conformance, earnings: earnings ? {
      totals: earnings.totals, listing: mine,
      listings: (earnings.listings ?? []).map(({ handle, tasks, gross, earned }) => ({ handle, tasks, gross, earned })),
      lines: (earnings.lines ?? []).map(({ id, handle, kind, created_at, fee, earned, share_percent, status }) => ({ id, handle, kind, created_at, fee, earned, share_percent, status })),
    } : null };
  }));
  handle("listing:check", ({ handle: name }) => authorized(() => api.request("POST", `${listingPath(name)}/conformance`, {}).then((body) => body.run)));
  handle("listing:submit", ({ handle: name, sellerName, feeCents }) => authorized(() => api.request("POST", `${listingPath(name)}/submission`, {
    seller_name: String(sellerName ?? "").trim(),
    ...(feeCents ? { fee: { amount: String(feeCents), currency: "USD" } } : {}),
  })));
  handle("listing:withdraw", ({ handle: name }) => authorized(() => api.request("DELETE", `${listingPath(name)}/submission`)));
  handle("listing:unpublish", ({ handle: name, title }) => authorized(async () => {
    if (!(await confirm({ message: `Take “${title || name}” off public Agents?`, detail: "People can no longer find or start it. Your own workspace keeps it.", action: "Take down" }))) return { done: false };
    await api.request("DELETE", `${listingPath(name)}/publication`);
    return { done: true };
  }));
  handle("listing:remove", ({ handle: name, title }) => authorized(async () => {
    if (!(await confirm({ message: `Remove the listing “${title || name}”?`, detail: "It leaves Agents for your workspace. The agent itself stays in My agents.", action: "Remove" }))) return { done: false };
    await api.request("DELETE", listingPath(name));
    return { done: true };
  }));
}

module.exports = { register, secretRow, secretBody, secretChange, usageRow, browserSiteRow };
