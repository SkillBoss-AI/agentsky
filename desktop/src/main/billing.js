"use strict";

const fs = require("node:fs");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { ApiError } = require("./api");

const CHECKOUT_PARTITION = "agentsky-checkout";
const TOPUP_AMOUNTS = new Set([10, 20, 50, 100]);
const USAGE_GROUPS = new Set(["day", "kind", "session", "api_key"]);
const USAGE_SOURCES = new Set(["session", "api_key"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const sameOrigin = (url, base) => {
  try {
    return new URL(base).origin === url.origin;
  } catch {
    return false;
  }
};

const isStripe = (url) => url.protocol === "https:" && (url.hostname === "stripe.com" || url.hostname.endsWith(".stripe.com"));

/**
 * What a payment window does with an address its page is about to open:
 * `stay` on Stripe's own pages; `paid` with the session id when Stripe sends
 * the person back from a top-up; `card` with how a card form ended; `canceled`
 * when they went back without paying; `outside` for anything else, which
 * opens in the browser while the window stays put.
 */
function checkoutStep(address, { appBase, consoleBase }) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return { type: "outside" };
  }
  if (isStripe(url)) return { type: "stay" };
  if (sameOrigin(url, appBase) && url.pathname === "/api/billing/topup/return") {
    const sessionId = url.searchParams.get("session_id");
    return sessionId ? { type: "paid", sessionId } : { type: "canceled" };
  }
  if (sameOrigin(url, appBase) && url.pathname === "/settings" && url.searchParams.get("topup") === "canceled") return { type: "canceled" };
  if (sameOrigin(url, consoleBase) && url.pathname === "/api/billing/card-setup/done") {
    if (url.searchParams.get("session_id")) return { type: "card", outcome: "added" };
    const shown = url.searchParams.get("app");
    return { type: "card", outcome: shown === "added" || shown === "canceled" ? shown : "error" };
  }
  return { type: "outside" };
}

/**
 * Opens Stripe's payment pages in a window of their own: a fresh in-memory
 * session with no preload, no permissions and no app cookies, so the page
 * never sees the person's token. The window may only show Stripe; when Stripe
 * sends the person back, the window closes and the answer is
 * `{ type: "paid", sessionId }`, `{ type: "card", outcome }` or
 * `{ type: "canceled" }` (also when the person closes it).
 */
function createCheckout({ BrowserWindow, session, parent, appBase, consoleBase, openOutside }) {
  let open = null;
  let prepared = false;
  const prepare = () => {
    if (prepared) return;
    prepared = true;
    const checkout = session.fromPartition(CHECKOUT_PARTITION);
    checkout.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
    checkout.setPermissionCheckHandler(() => false);
  };
  return function openCheckout(url, title) {
    if (open) {
      open.focus();
      return Promise.reject(new Error("A payment page is already open."));
    }
    if (checkoutStep(url, { appBase, consoleBase }).type !== "stay") return Promise.reject(new Error("The payment page could not be opened. Try again."));
    prepare();
    return new Promise((resolve) => {
      const win = new BrowserWindow({
        parent: parent() ?? undefined,
        width: 520,
        height: 760,
        minWidth: 420,
        minHeight: 520,
        title: `AgentSky — ${title}`,
        show: false,
        backgroundColor: "#ffffff",
        webPreferences: { partition: CHECKOUT_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
      });
      open = win;
      let answer = { type: "canceled" };
      const finish = (next) => {
        answer = next;
        if (!win.isDestroyed()) win.close();
      };
      const steer = (event, address) => {
        const step = checkoutStep(address, { appBase, consoleBase });
        if (step.type === "stay") return;
        event.preventDefault();
        if (step.type === "outside") openOutside(address);
        else finish(step);
      };
      win.on("page-title-updated", (event) => event.preventDefault());
      win.webContents.on("will-navigate", steer);
      win.webContents.on("will-redirect", steer);
      win.webContents.setWindowOpenHandler(({ url: address }) => {
        openOutside(address);
        return { action: "deny" };
      });
      win.once("ready-to-show", () => win.show());
      win.on("closed", () => {
        open = null;
        resolve(answer);
      });
      void win.loadURL(url).catch(() => {});
    });
  };
}

function usageQuery({ from, to, groupBy, source } = {}) {
  const query = new URLSearchParams();
  if (DAY.test(String(from ?? ""))) query.set("from", String(from));
  if (DAY.test(String(to ?? ""))) query.set("to", String(to));
  if (USAGE_GROUPS.has(groupBy)) query.set("group_by", groupBy);
  if (USAGE_SOURCES.has(source)) query.set("source", source);
  return query.size ? `?${query}` : "";
}

/** The web's Export CSV query: the range and source the usage page shows, as a CSV. */
function exportQuery({ from, to, source } = {}) {
  const query = new URLSearchParams();
  if (DAY.test(String(from ?? ""))) query.set("from", String(from));
  if (DAY.test(String(to ?? ""))) query.set("to", String(to));
  if (USAGE_SOURCES.has(source)) query.set("source", source);
  query.set("format", "csv");
  return `?${query}`;
}

/**
 * Saves the usage in a range where `choose(name)` says, from the platform's
 * own export (`GET /v1/billing/usage/export`, the one the web's Export CSV,
 * `sky billing export` and the API use), streamed to the file. Answers the
 * path, or null when the person cancelled.
 */
async function saveUsageExport({ api, range = {}, choose }) {
  const name = DAY.test(String(range.from ?? "")) && DAY.test(String(range.to ?? "")) ? `agentsky-usage-${range.from}-${range.to}.csv` : "agentsky-usage.csv";
  const target = await choose(name);
  if (!target) return null;
  const response = await api.fetch(`${api.apiBase}/billing/usage/export${exportQuery(range)}`, { headers: api.headers({ accept: "text/csv" }) });
  if (!response.ok || !response.body) {
    const error = (await response.json().catch(() => null))?.error;
    throw new ApiError(response.status, error?.code ?? "request_failed", error?.message ?? "Usage could not be exported. Try again.");
  }
  await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(target));
  return target;
}

const ACCOUNT = { workspace: null };

/**
 * The one read of the person's billing that every surface shows: the balance
 * is the consumer app's number, the one the web shows beside the account, and
 * whether a card is on file comes from the platform. If the balance read fails
 * for any reason but a sign-out, the platform's balance stands in. With
 * `card: false` only the balance is read, and a failure is thrown.
 */
async function readBilling({ api, card = true }) {
  if (!card) {
    const balance = await api.request("GET", "/consumer/billing", undefined, ACCOUNT);
    const balanceUsd = Number(balance.balanceUsd) || 0;
    return { balanceUsd, spendableUsd: balance.spendableUsd === null ? null : Number.isFinite(balance.spendableUsd) ? balance.spendableUsd : balanceUsd };
  }
  const [balance, status] = await Promise.all([
    api.request("GET", "/consumer/billing", undefined, ACCOUNT).catch((error) => { if (error?.status === 401) throw error; return null; }),
    api.request("GET", "/billing"),
  ]);
  return { balanceUsd: balance ? Number(balance.balanceUsd) || 0 : Number(status.balance_usd) || 0, cardOnFile: status.card_on_file === true };
}

/**
 * Registers Billing for the page: the balance and card the first run reads,
 * the web Billing's wallet, auto top-up and account usage, and buying credit
 * or saving a card on Stripe's pages inside the app (`openCheckout`).
 */
function register({ handle, api, authorized, openCheckout, chooseSaveFile = async () => null }) {
  handle("billing:add-card", () => authorized(async () => {
    const { url } = await api.request("POST", "/billing/card-setup", {});
    const ended = await openCheckout(url, "Add a card");
    return { outcome: ended.type === "card" ? ended.outcome : "canceled" };
  }));
  handle("billing:account", () => authorized(() => api.request("GET", "/consumer/billing/account", undefined, ACCOUNT)));
  handle("billing:usage", (range) => authorized(() => api.request("GET", `/billing/usage${usageQuery(range)}`, undefined, ACCOUNT)));
  handle("billing:export-usage", (range) => authorized(async () => ({ saved: await saveUsageExport({ api, range, choose: chooseSaveFile }) })));
  handle("billing:auto-topup", (change) => authorized(() => api.request("PATCH", "/billing/auto-topup", {
    ...(typeof change.enabled === "boolean" ? { enabled: change.enabled } : {}),
    ...(typeof change.thresholdUsd === "number" ? { threshold_usd: change.thresholdUsd } : {}),
    ...(typeof change.amountUsd === "number" ? { amount_usd: change.amountUsd } : {}),
  }, ACCOUNT)));
  handle("billing:top-up", ({ amountUsd }) => authorized(async () => {
    const amount = Number(amountUsd);
    if (!TOPUP_AMOUNTS.has(amount)) throw new Error("Choose one of the amounts shown.");
    const started = await api.request("POST", "/consumer/billing/topup", { amountUsd: amount }, ACCOUNT);
    if (started.charged) return { state: "success", amountUsd: amount, balanceUsd: Number(started.balanceUsd) || 0 };
    if (!started.url) throw new Error("The payment page could not be opened. Try again.");
    const ended = await openCheckout(started.url, "Add credits");
    if (ended.type !== "paid") return { state: "canceled" };
    const confirmed = await api.request("POST", "/consumer/billing/topup", { sessionId: ended.sessionId }, ACCOUNT).catch(() => ({ state: "error" }));
    return { state: confirmed.state ?? "error", ...(confirmed.state === "success" ? { amountUsd: Number(confirmed.amountUsd) || amount } : {}) };
  }));
}

module.exports = { register, readBilling, createCheckout, checkoutStep, usageQuery, exportQuery, saveUsageExport, CHECKOUT_PARTITION };
