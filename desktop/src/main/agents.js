"use strict";

const crypto = require("node:crypto");
const { ApiError } = require("./api");

const agentPath = (id) => `/saved-agents/${encodeURIComponent(String(id))}`;
const matchPath = (id) => `/arena/personal/${encodeURIComponent(String(id))}`;
const requestKey = () => crypto.randomUUID().replace(/-/g, "");
const PNG_DATA_URL = "data:image/png;base64,";

/** The part of the window a comparison chart occupies, in whole pixels, for capturing it; null when it is no area. */
function chartRect(rect) {
  const [x, y, width, height] = ["x", "y", "width", "height"].map((key) => Math.round(Number(rect?.[key])));
  if (![x, y, width, height].every(Number.isFinite) || width < 1 || height < 1) return null;
  return { x: Math.max(0, x), y: Math.max(0, y), width, height };
}

/** The bytes of a PNG the page hands back for saving; anything but a PNG data URL is refused. */
function pngBytes(dataUrl) {
  if (typeof dataUrl !== "string" || !dataUrl.startsWith(PNG_DATA_URL)) throw new ApiError(400, "invalid_request", "That is not a chart image.");
  return Buffer.from(dataUrl.slice(PNG_DATA_URL.length), "base64");
}

const strings = (value) => (Array.isArray(value) ? value.map(String) : []);

/** What the New agent form sends to the consumer app, with one request id per attempt. */
function createFields({ requestId, name, description, agentType, llm, reasoningEffort, capabilities, skillIds, connectionSupport, accountSetup } = {}) {
  return {
    requestId: typeof requestId === "string" && requestId ? requestId : requestKey(),
    name: String(name ?? ""),
    displayName: String(name ?? ""),
    ...(typeof description === "string" && description.trim() ? { description: description.trim().slice(0, 500) } : {}),
    agentType: String(agentType ?? ""),
    llm: String(llm ?? ""),
    ...(reasoningEffort ? { reasoningEffort: String(reasoningEffort) } : {}),
    capabilities: strings(capabilities),
    skillIds: strings(skillIds),
    ...(connectionSupport && typeof connectionSupport === "object" ? { connectionSupport: supportFields(connectionSupport) } : {}),
    ...(accountSetup && typeof accountSetup === "object" ? { accountSetup: accountFields(accountSetup) } : {}),
  };
}

/** An agent's own provider account setup as the consumer app stores it: the chosen setup and the text of each field, nothing else. */
function accountFields({ mode, values } = {}) {
  const entries = values && typeof values === "object" ? Object.entries(values).filter(([, value]) => typeof value === "string") : [];
  return { mode: String(mode ?? ""), values: Object.fromEntries(entries) };
}

/** What a new chat carries when it starts on one of the person's saved agents. */
function startFields({ agentId } = {}) {
  return agentId ? { agentId: String(agentId) } : {};
}

/** Which channels and whether connectors an agent allows, as the platform stores the declaration. */
function supportFields({ channels, connectors } = {}) {
  return { channels: channels === "all" ? "all" : strings(channels), connectors: connectors === "none" ? "none" : "all" };
}

/** A person's verdict on a match, as the consumer app's vote route takes it. */
function voteFields({ winnerColumnId, outcome, why, failures, ranking, comment } = {}) {
  const tagged = failures && typeof failures === "object" ? Object.entries(failures).map(([column, tags]) => [column, strings(tags)]).filter(([, tags]) => tags.length > 0) : [];
  return {
    winnerColumnId: winnerColumnId ? String(winnerColumnId) : null,
    outcome: winnerColumnId ? "win" : outcome === "both_bad" ? "both_bad" : "tie",
    why: strings(why),
    failures: Object.fromEntries(tagged),
    ...(winnerColumnId && strings(ranking).length > 1 ? { ranking: strings(ranking) } : {}),
    ...(typeof comment === "string" && comment.trim() ? { comment } : {}),
  };
}

/** A voter's comment on their match, as the consumer app's comment route takes it; publishing needs the person's explicit yes. */
function commentFields({ body, consent } = {}) {
  return { body: String(body ?? "").slice(0, 4000), consent: consent === true };
}

/** A rename or a move to another engine and model, as the consumer app's settings change takes it. */
function settingsFields({ name, agentType, llm, reasoningEffort } = {}) {
  return { name: String(name ?? ""), agentType: String(agentType ?? ""), llm: String(llm ?? ""), reasoningEffort: reasoningEffort ? String(reasoningEffort) : null };
}

/**
 * The agent a change to its own permission for one target rewrites, or a refusal when the change is not a setting:
 * `permission` is allow, ask, deny, or null to go back to the workspace's setting.
 */
function permissionChange({ id, target, permission } = {}) {
  if (typeof id !== "string" || !id || typeof target !== "string" || !/^[A-Za-z][A-Za-z0-9_.]{0,200}$/.test(target) || !(permission === null || ["allow", "ask", "deny"].includes(permission))) {
    throw new ApiError(400, "invalid_request", "That is not a setting.");
  }
  return `/agents/${encodeURIComponent(id)}`;
}

/** What removing an agent does, as its confirm says: archive one with chats on record, delete one with none. */
const removal = (sessionCount) => (typeof sessionCount === "number" && sessionCount === 0 ? "delete" : "archive");

/**
 * Registers what the My agents, Market, Arena and Developer pages ask the
 * main process for. `confirm` shows a native question and resolves to whether
 * the person agreed; `opened` tells the app a thread was started outside the
 * new-chat composer.
 */
function register({ handle, api, authorized: checked, confirm, openOutside, appBase, timezone, context = () => ({}), opened = () => {}, captureChart = async () => null, captureResult = async () => { throw new ApiError(409, "required_action", "Update the Mac app to export this Result."); }, saveChart = async () => null }) {
  const authorized = async (work) => {
    if (!api.token()) throw new ApiError(401, "signed_out", "Sign in to AgentSky first.");
    return checked(work);
  };

  handle("sky:open", () => authorized(() => api.request("POST", "/consumer/sky").then((body) => body.thread_id)));
  handle("sky:thread", () => authorized(() => api.request("GET", "/consumer/sky").then((body) => body.thread_id ?? null)));
  handle("agents:list", () => authorized(() => api.request("GET", "/saved-agents").then((body) => body.agents)));
  handle("agents:composer", () => authorized(() => api.request("GET", "/saved-agents?for=composer").then((body) => body.agents)));
  handle("agents:form", () => authorized(() => api.request("GET", "/saved-agents?for=form")));
  handle("agents:read", ({ id }) => authorized(() => api.request("GET", agentPath(id))));
  handle("agents:prompt", ({ id }) => authorized(() => api.request("GET", `/agents/${encodeURIComponent(String(id))}`).then((body) => body.agent)));
  handle("agents:prompt-versions", ({ id }) => authorized(() => api.request("GET", `/agents/${encodeURIComponent(String(id))}/prompt/versions`).then((body) => body.versions)));
  handle("agents:save-prompt", ({ id, prompt, expectedVersion }) => authorized(() => {
    if (typeof prompt !== "string" || !(expectedVersion === null || Number.isSafeInteger(expectedVersion) && expectedVersion > 0)) throw new ApiError(400, "invalid_request", "Prompt text and its base version are required.");
    return api.request("PUT", `/agents/${encodeURIComponent(String(id))}/prompt`, { prompt, expectedVersion });
  }));
  handle("agents:record", () => authorized(() => api.request("GET", "/record/agents").then((body) => body.agents ?? [])));
  handle("agents:create", (payload) => authorized(() => api.request("POST", "/saved-agents", createFields(payload))));
  handle("agents:set-account", ({ id, accountSetup }) => authorized(() => api.request("PATCH", agentPath(id), { accountSetup: accountFields(accountSetup) })));
  handle("agents:update", ({ id, settings }) => authorized(() => api.request("PATCH", agentPath(id), { settings: settingsFields(settings) })));
  handle("agents:set-support", ({ id, connectionSupport }) => authorized(() => api.request("PATCH", agentPath(id), { connectionSupport: supportFields(connectionSupport) })));
  handle("agents:permissions", ({ id }) => authorized(() => api.request("GET", `/permissions?${new URLSearchParams({ agent: String(id ?? "") })}`)));
  handle("agents:set-permission", ({ id, target, permission }) => authorized(async () => {
    const path = permissionChange({ id, target, permission });
    const { agent } = await api.request("GET", path);
    const kept = (Array.isArray(agent?.permissions) ? agent.permissions : []).filter((entry) => entry?.target !== target);
    await api.request("PATCH", path, { expectedVersion: agent.version, permissions: permission ? [...kept, { target, permission }] : kept });
    return null;
  }));
  handle("agents:remove", ({ id, name, sessionCount }) => authorized(async () => {
    const archive = removal(sessionCount) === "archive";
    const agreed = await confirm({
      message: `Delete “${name}”?`,
      detail: archive
        ? "It has run chats, so it will be archived: those chats and their history stay readable, and it can't start new ones. This can't be undone."
        : "It has no chats on record, so it will be deleted permanently. This can't be undone.",
      action: archive ? "Archive" : "Delete",
    });
    // The web's own removal decides, from the agent's chats at this moment: the confirm's wording is from the list.
    return agreed ? api.request("DELETE", agentPath(id)) : { removed: null };
  }));

  handle("market:list", () => authorized(() => api.request("GET", "/consumer/market")));
  handle("market:read", ({ handle: name }) => authorized(() => api.request("GET", `/consumer/market/${encodeURIComponent(String(name))}`).then((body) => body.agent)));
  handle("market:use", ({ handle: name, title, text, fee, feeDetail }) => authorized(async () => {
    if (fee) {
      const agreed = await confirm({ message: `${title} asks ${fee} for each task`, detail: String(feeDetail ?? ""), action: "Start" });
      if (!agreed) return { started: false };
    }
    const started = await api.request("POST", "/consumer/market", { handle: String(name), ...(text ? { text: String(text) } : {}) });
    await opened({ threadId: started.playgroundId, sessionId: started.sessionId, title: String(title ?? name) });
    return { started: true, id: started.playgroundId, sessionId: started.sessionId };
  }));
  handle("market:prices", () => authorized(() => api.request("GET", "/gateway/prices")));
  handle("market:experience", ({ experience, title, text, requestId, workspace }) => authorized(async () => {
    const bound = { ...context(), bearerToken: api.token() };
    const current = () => api.token() === bound.bearerToken && context().generation === bound.generation;
    const key = requestId === undefined ? requestKey() : requestId;
    if (typeof key !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(key)) throw new ApiError(400, "invalid_request", "requestId must be 16 to 100 letters, digits, dashes or underscores");
    if (workspace !== undefined && workspace !== null && (typeof workspace !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(workspace))) throw new ApiError(400, "invalid_request", "workspace must name a workspace or be null");
    const source = { ...bound, workspace: workspace === undefined ? bound.workspace : workspace };
    let started = null;
    try {
      started = await api.request("POST", "/threads/experiences", { experience: String(experience), text: String(text ?? ""), requestId: key, timezone: timezone() }, source);
      if (!current()) throw new ApiError(0, "account_changed", "Sign-in changed. Try again from your current account.");
      await opened({ threadId: started.playgroundId, sessionId: started.sessionId, title: String(title ?? experience), context: source });
      if (!current()) throw new ApiError(0, "account_changed", "Sign-in changed. Try again from your current account.");
      return { id: started.playgroundId, sessionId: started.sessionId };
    } catch (error) {
      if (!current()) throw new ApiError(0, "account_changed", "Sign-in changed. Try again from your current account.");
      for (const key of ["playgroundId", "sessionId"]) {
        const value = error?.details?.[key] ?? started?.[key];
        if (typeof value === "string" && /^[a-zA-Z0-9_-]{1,200}$/.test(value)) error[key] = value;
      }
      throw error;
    }
  }));
  handle("market:open-on-web", async ({ path }) => { await openOutside(new URL(String(path ?? "/"), appBase).href); });

  handle("arena:match", ({ id }) => authorized(() => api.request("GET", matchPath(id))));
  handle("arena:vote", ({ id, ...vote }) => authorized(() => {
    const ballot = voteFields(vote);
    return api.request("POST", `${matchPath(id)}/vote`, ballot.comment ? { ...ballot, commentConsent: true } : ballot);
  }));

  const captureArenaChart = async ({ rect, target, filePath, replaceExisting }, options = {}) => {
    if (options.isCurrent?.() === false) throw new ApiError(409, "required_action", "The chart owner changed.");
    if ((rect === undefined) === (target === undefined)) throw new ApiError(400, "invalid_request", "Choose a rectangle or a thread Result target.");
    const area = target === undefined ? chartRect(rect) : null;
    if (target === undefined && !area) throw new ApiError(400, "invalid_request", "There is no chart to capture.");
    const image = target === undefined ? { dataUrl: await captureChart(area) } : await captureResult(target, options);
    if (options.isCurrent?.() === false) throw new ApiError(409, "required_action", "The chart owner changed.");
    if (filePath !== undefined) {
      const bytes = pngBytes(image.dataUrl);
      const result = await saveChart(bytes, { filePath, replaceExisting }, options);
      return { ...result, receipt: { status: "saved", bytes: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex") } };
    }
    return image;
  };
  handle("arena:chart-image", async (input) => (await captureArenaChart(input)).dataUrl);
  const saveArenaChart = (input, options = {}) => {
    if (options.isCurrent?.() === false) throw new ApiError(409, "required_action", "The chart owner changed.");
    if (input.fileId !== undefined) {
      if (input.dataUrl !== undefined || !options.isCurrent) throw new ApiError(400, "invalid_request", "Choose inline PNG bytes or an authorized workspace file.");
      require("./transfer-authorization").fileSourceFields(input);
      return saveChart(null, input, options);
    }
    return saveChart(pngBytes(input.dataUrl), input, options);
  };
  handle("arena:save-chart", saveArenaChart);
  handle("arena:comment", ({ id }) => authorized(() => api.request("GET", `${matchPath(id)}/comment`)));
  handle("arena:post-comment", ({ id, body, consent }) => authorized(() => api.request("POST", `${matchPath(id)}/comment`, commentFields({ body, consent }))));
  handle("arena:remove-comment", ({ id }) => authorized(() => api.request("DELETE", `${matchPath(id)}/comment`)));

  handle("developer:hub", () => authorized(() => api.request("GET", "/consumer/developer")));
  return { captureArenaChart, saveArenaChart };
}

module.exports = { register, chartRect, pngBytes, startFields, createFields, accountFields, supportFields, settingsFields, removal, voteFields, commentFields, permissionChange };
