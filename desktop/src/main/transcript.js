"use strict";

const { requireExternalOpen } = require("./external-browser");

const { ApiError } = require("./api");
const { readBilling } = require("./billing");
const { isModelUsageKind, usageCoverage } = require("./usage-kind");

const VOTES = new Set(["up", "down"]);
const sessionPath = (id) => `/sessions/${encodeURIComponent(String(id))}`;
const text = (value, limit) => String(value ?? "").slice(0, limit);

/** A thumb as the consumer app's feedback route takes it: a verdict with its reasons and note, or null to take it back. */
function feedbackBody({ messageId, feedback }) {
  if (typeof messageId !== "string" || !messageId) throw new ApiError(400, "invalid_request", "That message cannot take feedback.");
  if (feedback === null || feedback === undefined) return { messageId, feedback: null };
  const vote = typeof feedback === "string" ? feedback : feedback.vote;
  if (!VOTES.has(vote)) throw new ApiError(400, "invalid_request", "Feedback is a thumb up or a thumb down.");
  return {
    messageId,
    feedback: {
      vote,
      reasons: Array.isArray(feedback.reasons) ? feedback.reasons.filter((id) => typeof id === "string").slice(0, 12) : [],
      details: text(feedback.details, 2000),
    },
  };
}

/** A pasted credential as the consumer app's vault route takes it. */
function secretBody({ name, host, header, valueTemplate, value }) {
  return { name: text(name, 128), host: text(host, 253), header: text(header, 128), valueTemplate: text(valueTemplate, 256), value: text(value, 2000) };
}

const usd = (value) => Math.round((Number(value) || 0) * 1_000_000) / 1_000_000;
const count = (value) => Math.max(0, Math.round(Number(value) || 0));

/**
 * A session's ledger totals as the web's cost readout reads them: what was
 * billed, its parts, the list price, tokens by kind with their prices when
 * every call recorded them, turns and time.
 */
function usageTotals(usage) {
  const totals = usage?.totals ?? {};
  const costs = totals.tokenCostsUsd;
  const budgetUsd = usage?.budget?.max_list_cost?.amount_usd;
  const billedUsd = totals.billedCostUsd;
  const budget = typeof budgetUsd === "string" && budgetUsd.trim() !== "" && Number.isFinite(Number(budgetUsd)) && Number(budgetUsd) >= 0
    ? { limitUsd: Number(budgetUsd), reached: usage.budget.reached === true, billedUsd: typeof billedUsd === "number" && Number.isFinite(billedUsd) && billedUsd >= 0 ? billedUsd : null } : null;
  return {
    budget,
    billedUsd: usd(totals.billedCostUsd),
    listUsd: typeof totals.listCostUsd === "number" ? usd(totals.listCostUsd) : null,
    modelListUsd: typeof totals.modelListCostUsd === "number" ? usd(totals.modelListCostUsd) : null,
    modelUsd: usd(totals.modelBilledCostUsd),
    toolsUsd: usd(totals.capabilityCallCostUsd),
    connectorsUsd: usd(totals.connectorCallCostUsd),
    runtimeUsd: usd(totals.runtimeCostUsd),
    coveredBy: usageCoverage(totals.coveredBy),
    tokens: { input: count(totals.inputTokens), cachedInput: count(totals.cachedInputTokens), output: count(totals.outputTokens), cacheCreation: count(totals.cacheCreationTokens) },
    tokenCostsUsd: costs && typeof costs === "object" ? { input: usd(costs.input), cachedInput: usd(costs.cachedInput), output: usd(costs.output), cacheCreation: usd(costs.cacheCreation) } : null,
    turns: count(totals.turns),
    durationMs: totals.durationComplete === false ? null : count(totals.durationMs),
  };
}

const RECEIPT_PAGES = 20;

/** A session's per-turn receipts from its usage ledger, oldest first, as the web's transcript reads them: when each was recorded, how long it ran and whether it was interrupted. */
function turnReceipts(entries, { includeCosts = false } = {}) {
  return (Array.isArray(entries) ? entries : [])
    .filter((entry) => isModelUsageKind(entry?.kind) && (includeCosts || typeof entry.at === "string" && Number.isFinite(Date.parse(entry.at))))
    .map((entry) => ({
      ...(entry.kind === "native_usage" ? { kind: entry.kind, provenance: entry.provenance, coveredBy: entry.coveredBy ?? null } : {}),
      at: typeof entry.at === "string" && Number.isFinite(Date.parse(entry.at)) ? entry.at : null,
      durationMs: Number.isFinite(entry.durationMs) && entry.durationMs >= 0 ? entry.durationMs : null,
      interrupted: entry.interrupted === true,
      ...(includeCosts ? { billedCostUsd: entry.basis !== "blinded" && Number.isFinite(entry.billedCostUsd) && entry.billedCostUsd >= 0 ? entry.billedCostUsd : null } : {}),
    }))
    .sort((a, b) => (a.at === null ? Infinity : Date.parse(a.at)) - (b.at === null ? Infinity : Date.parse(b.at)));
}

async function readTurnReceipts(api, sessionId, includeCosts = false) {
  const entries = [];
  let cursor = null;
  let complete = false;
  let expectedTurns = null;
  const seen = new Set();
  for (let page = 0; page < RECEIPT_PAGES; page += 1) {
    const answer = await api.request("GET", `${sessionPath(sessionId)}/usage?limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    if (includeCosts) {
      if (!Array.isArray(answer?.entries) || answer.cursor && (typeof answer.cursor !== "string" || seen.has(answer.cursor))) break;
      expectedTurns = Number.isSafeInteger(answer?.totals?.turns) && answer.totals.turns >= 0 ? answer.totals.turns : null;
      if (answer.cursor) seen.add(answer.cursor);
    }
    entries.push(...(answer?.entries ?? []));
    if (!answer?.cursor || answer.cursor === cursor) {
      complete = includeCosts && answer?.cursor === null;
      break;
    }
    cursor = answer.cursor;
  }
  const receipts = turnReceipts(entries, { includeCosts });
  return includeCosts ? { receipts, complete: complete && expectedTurns !== null && expectedTurns === receipts.length } : receipts;
}

const HYPIT_STUDIO_PORT = 5179;
const PORT_ADDRESS = /^https:\/\/app-[a-z0-9]{16,}\.[a-z0-9.-]+\/$/;

/**
 * Opens a Hypit session's Studio in the person's browser: the studio's port is exposed privately and a
 * single-use entry link signs this browser in to it. Answers the studio's address, never the entry link.
 */
async function openHypitStudio(api, sessionId, openOutside) {
  const portPath = `${sessionPath(sessionId)}/ports/${HYPIT_STUDIO_PORT}`;
  const exposed = await api.request("PUT", portPath, {});
  const address = typeof exposed?.url === "string" && PORT_ADDRESS.test(exposed.url) ? exposed.url : null;
  if (!address) throw new ApiError(502, "bad_studio", "The studio address looks wrong.");
  const grant = await api.request("POST", `${portPath}/grants`, { path: "/" });
  if (typeof grant?.url !== "string" || !grant.url.startsWith(address)) throw new ApiError(502, "bad_studio", "The studio address looks wrong.");
  await requireExternalOpen(openOutside, grant.url);
  return { url: address };
}

/** A side question as the consumer app's side-chat route takes it, bounded. */
function sideChatBody({ transcript, history, question, quote }) {
  const turns = (Array.isArray(history) ? history : [])
    .filter((entry) => (entry?.role === "user" || entry?.role === "assistant") && typeof entry.content === "string")
    .slice(-24)
    .map((entry) => ({ role: entry.role, content: text(entry.content, 16000) }));
  return { transcript: text(transcript, 60000), history: turns, question: text(question, 8000), quote: typeof quote === "string" && quote ? text(quote, 4000) : null };
}

const REVIEW_EVENTS = new Set(["COMMENT", "APPROVE", "REQUEST_CHANGES"]);

/** A Code Review request as the consumer app's route takes it: the pull request the conversation remembers, read or open
 *  (read and remember) a pull request, or post a review on the head that was read. */
function codeReviewBody(request) {
  if (request?.action === "current") return { action: "current" };
  const url = text(request?.url, 400);
  if (request?.action === "review") {
    return { action: "review", url, head: text(request.head, 80), body: text(request.body, 65000), event: REVIEW_EVENTS.has(request.event) ? request.event : "COMMENT" };
  }
  return { action: request?.action === "open" ? "open" : "read", url };
}

/** What the out-of-credits notice shows: the spendable balance. */
function creditState(balance) {
  return { balanceUsd: balance?.spendableUsd === null ? null : Number(balance?.spendableUsd ?? balance?.balanceUsd) || 0 };
}

/** Uses the existing platform recovery owner with the credential and workspace the notice read. */
async function sessionRecovery(api, { sessionId, workspace, revision }, method = "GET") {
  if (typeof sessionId !== "string" || !sessionId || typeof workspace !== "string") throw new ApiError(400, "invalid_request", "Choose a session and workspace.");
  if (method === "POST" && (typeof revision !== "string" || !revision)) throw new ApiError(400, "invalid_request", "Your plan's status changed. Reopen this chat.");
  const path = `${sessionPath(sessionId)}/subscription-recovery`;
  const token = api.token();
  if (!token) throw new ApiError(401, "signed_out", "Sign in to AgentSky first.");
  const currentWorkspace = () => api.universe(path) || "";
  const check = () => {
    if (api.token() !== token || currentWorkspace() !== workspace) throw new ApiError(409, "scope_changed", "Your account or workspace changed. Reopen this conversation.");
  };
  check();
  try {
    const answer = await api.request(method, path, method === "POST" ? { revision } : undefined, { workspace: workspace || null, bearerToken: token });
    check();
    return answer;
  } catch (error) {
    check();
    if (error?.status === 409) throw new ApiError(409, "recovery_changed", "Your plan's options changed. Choose again.");
    throw error;
  }
}

/**
 * Registers what the transcript and the composer's notices ask the main
 * process for: feedback on a message, answering a price confirmation, a
 * side question about the session, Code Review on a pull request, what the
 * session started with and moving saved secrets to the workspace,
 * opening Settings to connect a plan or add credit, saving a pasted credential in
 * the conversation's vault, the credit state behind the out-of-credits
 * notice, a session's cost, usage and per-turn receipts, and a Hypit session's Studio.
 */
/** The public answer body for a request: one option, or free text. */
function requestAnswerBody({ optionId, text, fileIds, expectedQuestion }) {
  if (fileIds !== undefined) {
    if (!Array.isArray(fileIds) || !fileIds.length || fileIds.length > 20
      || fileIds.some(id => typeof id !== "string" || !/^file_[A-Za-z0-9_-]+$/.test(id))
      || new Set(fileIds).size !== fileIds.length || optionId !== undefined || text !== undefined
      || !expectedQuestion || typeof expectedQuestion !== "object" || Array.isArray(expectedQuestion))
      throw new ApiError(400, "invalid_request", "Choose valid files for the saved question.");
    return { file_ids: [...fileIds], expected_question: expectedQuestion };
  }
  if (typeof optionId === "string" && optionId) return { option_id: optionId };
  return { text: String(text ?? "").trim() };
}

/** One click, text, key or scroll, or a tab switched to, opened (blank) or closed, for the agent's browser during a hand-off, as the web's view sends it; null for anything else. */
function handoffAction(action) {
  const number = (value) => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null);
  if (action?.type === "click" && number(action.x) !== null && number(action.y) !== null) return { type: "click", x: number(action.x), y: number(action.y) };
  if (action?.type === "text" && typeof action.text === "string" && action.text) return { type: "text", text: action.text.slice(0, 2000) };
  if (action?.type === "key" && ["Enter", "Tab", "Backspace", "Escape"].includes(action.key)) return { type: "key", key: action.key };
  if (action?.type === "scroll" && number(action.x) !== null && number(action.y) !== null && number(action.deltaY) !== null) {
    return { type: "scroll", x: number(action.x), y: number(action.y), deltaY: Math.max(-1200, Math.min(1200, number(action.deltaY))) };
  }
  const tab = typeof action?.tab === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(action.tab) ? action.tab : null;
  if ((action?.type === "tab_select" || action?.type === "tab_close") && tab) return { type: action.type, tab };
  if (action?.type === "tab_open" && action.url === undefined) return { type: "tab_open" };
  return null;
}

function register({ handle, api, authorized, openSettings, openOutside }) {
  handle("sessions:subscription-recovery", (payload) => authorized(() => sessionRecovery(api, payload)));
  handle("sessions:continue-subscription", (payload) => authorized(() => sessionRecovery(api, payload, "POST")));
  handle("transcript:feedback", ({ sessionId }) => authorized(() => api.request("GET", `${sessionPath(sessionId)}/feedback`)));
  handle("transcript:set-feedback", ({ sessionId, ...rest }) => authorized(() => api.request("POST", `${sessionPath(sessionId)}/feedback`, feedbackBody(rest))));
  handle("transcript:handoff-frame", ({ sessionId, requestId }) => authorized(() => api.request("GET", `${sessionPath(sessionId)}/browser-handoff${requestId ? `?request_id=${encodeURIComponent(String(requestId))}` : ""}`)));
  handle("transcript:handoff-act", ({ sessionId, requestId, action }) => authorized(async () => {
    const checked = handoffAction(action);
    if (!checked) throw new ApiError(400, "invalid_request", "That is not an action the agent's browser takes.");
    return api.request("POST", `${sessionPath(sessionId)}/browser-handoff${requestId ? `?request_id=${encodeURIComponent(String(requestId))}` : ""}`, checked);
  }));
  handle("transcript:completion", ({ sessionId }) => authorized(() => api.request("GET", `/consumer/sessions/${encodeURIComponent(String(sessionId))}/completion-answer`)));
  handle("transcript:set-completion", ({ sessionId, didTheJob }) => authorized(() => api.request("PUT", `/consumer/sessions/${encodeURIComponent(String(sessionId))}/completion-answer`, { didTheJob: didTheJob === true })));
  handle("transcript:answer-spend", ({ sessionId, requestId, optionId }) => authorized(() => api.request("POST", `${sessionPath(sessionId)}/spend-answer`, { requestId: String(requestId), optionId: optionId === "confirm" || optionId === "raise" || optionId === "approve" ? optionId : "decline" })));
  // S1: the person's own approval or rejection of an agent's held call; an approval answers what the call returned, once.
  handle("transcript:decide-confirmation", ({ confirmationId, decision }) => authorized(() => api.request("POST", `/confirmations/${encodeURIComponent(String(confirmationId))}/${decision === "approve" ? "approve" : "reject"}`)));
  handle("transcript:answer-request", ({ sessionId, requestId, optionId, text, fileIds, expectedQuestion }) => authorized(() => api.request("POST", `/tasks/${encodeURIComponent(String(sessionId))}/requests/${encodeURIComponent(String(requestId))}/answer`, requestAnswerBody({ optionId, text, fileIds, expectedQuestion }))));
  handle("transcript:side-chat", ({ sessionId, ...rest }) => authorized(() => api.request("POST", `${sessionPath(sessionId)}/side-chat`, sideChatBody(rest))));
  handle("transcript:code-review", ({ sessionId, request }) => authorized(() => api.request("POST", `${sessionPath(sessionId)}/code-review`, codeReviewBody(request))));
  handle("transcript:started-with", ({ sessionId }) => authorized(() => api.request("GET", `${sessionPath(sessionId)}/started-with`)));
  handle("transcript:secret-move-plan", () => authorized(() => api.request("GET", "/workspace-secrets/move")));
  handle("transcript:secret-move", ({ replace }) => authorized(() => api.request("POST", "/workspace-secrets/move", { replace: (Array.isArray(replace) ? replace : []).slice(0, 200).map((entry) => ({ vault: text(entry?.vault, 128), name: text(entry?.name, 256) })) })));
  handle("transcript:connect-account", () => openSettings("plans"));
  handle("transcript:vault", ({ sessionId }) => authorized(() => api.request("GET", `${sessionPath(sessionId)}/secrets`)));
  handle("transcript:store-secret", ({ sessionId, ...rest }) => authorized(() => api.request("POST", `${sessionPath(sessionId)}/secrets`, secretBody(rest))));
  handle("transcript:credits", () => authorized(async () => creditState(await readBilling({ api, card: false }))));
  handle("transcript:buy-credits", () => openSettings("billing"));
  handle("transcript:session-cost", ({ sessionId }) => authorized(async () => usageTotals(await api.request("GET", `${sessionPath(sessionId)}/usage?limit=1`))));
  handle("transcript:turn-receipts", ({ sessionId, includeCosts }) => authorized(() => readTurnReceipts(api, sessionId, includeCosts === true)));
  handle("transcript:open-usage", () => openSettings("billing"));
  handle("transcript:hypit-studio", ({ sessionId }) => authorized(() => openHypitStudio(api, sessionId, openOutside)));
}

module.exports = { handoffAction, requestAnswerBody, sessionRecovery, register, openHypitStudio, feedbackBody, secretBody, sideChatBody, codeReviewBody, creditState, usageTotals, turnReceipts };
