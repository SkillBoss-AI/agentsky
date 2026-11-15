"use strict";

const http = require("node:http");
const { randomBytes } = require("node:crypto");
const { handleMcpRequest } = require("./local-tools/mcp-server");
const screenTools = require("./local-tools/screen-tools");
const browserTools = require("./local-tools/browser-tools");
const reminderTools = require("./local-tools/reminder-tools");
const historyTools = require("./local-tools/history-tools");
const pluginTools = require("./local-tools/plugin-tools");
const permissionTools = require("./local-tools/permission-tools");
const resultTools = require("./local-tools/result-tools");

const SERVER_NAME = "agentsky-mac";
const BROWSER_SERVER_NAME = "agentsky-browser";
const REMINDERS_SERVER_NAME = "agentsky-reminders";
const HISTORY_SERVER_NAME = "agentsky-history";
const PERMISSIONS_SERVER_NAME = "agentsky-permissions";
const RESULTS_SERVER_NAME = "agentsky-results";
/** The variable that hands a local turn its plugin route; `sky mac plugin-mcp` reads it from its environment. */
const PLUGINS_ENV = "AGENTSKY_MAC_PLUGINS_URL";
const BODY_LIMIT = 1_000_000;
// A first use of an app waits for the person's answer (up to two minutes), longer than either CLI waits by default.
const TOOL_TIMEOUT_SECONDS = 600;

/**
 * Environment for a turn that has the server: its MCP calls stay in the foreground of the turn. Claude Code otherwise
 * moves a call that is still waiting for the person's answer into the background and lets the turn end, and the turn's
 * end lets go of the screen the call is waiting to use. Shells and subagents can still run in the background.
 */
const SCREEN_ENV = Object.freeze({ CLAUDE_CODE_DISABLE_MCP_TASK_BACKGROUND: "1", CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: "0", MCP_TOOL_TIMEOUT: String(TOOL_TIMEOUT_SECONDS * 1000) });

/**
 * Computer use for one local Claude Code or Codex turn: the same screen tools
 * a cloud agent gets, served over MCP on a loopback port with a per-turn
 * secret in its path. The screen reach (and its indicator) starts on the first tool
 * call, so a turn that never uses the Mac shows nothing. `openReach()` answers
 * a ScreenReach, or null when computer use is off or macOS has not granted it;
 * `confirm(details)` asks the person before an app is first used.
 *
 * Answers `{ url, summary(), release(), close() }`: `summary()` is what the reach did (null
 * before its first call), `release()` ends the reach and answers its summary while the
 * server stays up for the chat's next turn, and `close()` ends the reach and the server.
 */
function startLocalScreenServer({ openReach, confirm }) {
  return startLocalReachServer({ tools: screenTools, openReach, confirm });
}

/**
 * The browser for one local Claude Code or Codex turn: the same browser tools
 * a cloud agent gets on this Mac, driving a window in the Mac app's browser
 * partition, so the run opens signed in to the same sites the chat shows. The
 * window opens on the first tool call. Answers `{ url, close() }` like
 * `startLocalScreenServer`, except that `close()` leaves the window: the chat's
 * next turn carries on in the same tabs, and a person can finish a sign-in there.
 */
function startLocalBrowserServer({ openReach, confirm, downloadOptions }) {
  return startLocalReachServer({ tools: browserTools, openReach, confirm, downloadOptions, keepReach: true });
}

function startLocalReachServer({ tools, openReach, confirm, downloadOptions, keepReach = false }) {
  return new Promise((resolve, reject) => {
    const route = `/mcp/${randomBytes(24).toString("hex")}`;
    let reach = null;
    let closed = false;
    const currentReach = () => {
      if (closed) return null;
      if (!reach) reach = openReach();
      return reach;
    };
    const server = http.createServer((req, res) => {
      if (req.url !== route) { res.writeHead(404); res.end(); return; }
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
        if (body.length > BODY_LIMIT) req.destroy();
      });
      req.on("end", async () => {
        try {
          const answer = await handleMcpRequest({ method: req.method, path: "/mcp", headers: req.headers, body }, {
            tools,
            get reach() { return currentReach(); },
            confirm,
            requestCurrent: () => !closed && !req.aborted && !res.destroyed,
            downloadOptions: typeof downloadOptions === "function" ? (file) => downloadOptions(file, { reach: currentReach(), requestCurrent: () => !closed && !req.aborted && !res.destroyed, lifetimeCurrent: () => !closed }) : undefined,
          });
          res.writeHead(answer.status, answer.headers);
          res.end(answer.body);
        } catch (error) {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: String(error?.message ?? error) }));
        }
      });
    });
    server.requestTimeout = 0;
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}${route}`,
        summary() {
          return typeof reach?.summary === "function" ? reach.summary() : null;
        },
        release(reason = "closed") {
          const ended = reach;
          if (!ended || keepReach) return ended?.summary?.() ?? null;
          reach = null;
          try { ended.end(reason); } catch {}
          return typeof ended.summary === "function" ? ended.summary() : null;
        },
        close(reason = "closed") {
          if (closed) return;
          closed = true;
          try {
            if (keepReach) reach?.downloads?.stop();
            else reach?.end(reason);
          } catch {}
          server.close();
        },
      });
    });
  });
}

/**
 * The break reminders on this Mac for every local Claude Code or Codex turn:
 * one server for the app's life, on a loopback port with a secret in its
 * path, whose tools list, add, change, delete, snooze and pause reminders that
 * `reminders` (a Reminders) keeps. Answers `{ url, close() }`.
 */
function startLocalRemindersServer({ reminders }) {
  return startLocalAppServer({ tools: reminderTools, reminders });
}

/**
 * The macOS permissions for every local Claude Code or Codex turn: one server for the app's life whose tools list
 * what AgentSky can need and get a missing one turned on, with System Settings opened at the switch and a guide
 * beside it. `permissions` is a `createPermissionRequester`. Answers `{ url, close() }`.
 */
function startLocalPermissionsServer({ permissions }) {
  return startLocalAppServer({ tools: permissionTools, permissions });
}

/**
 * Results for every local Claude Code or Codex turn: one server for the app's life whose `save_result` stores a file
 * the agent made in the person's Library and answers the link the app opens in its panel. `save({ name, bytes })`
 * answers the stored artifact; `appBase` is the app's web address. Answers `{ url, close() }`.
 */
function startLocalResultsServer({ save, appBase }) {
  return startLocalAppServer({ tools: resultTools, save, appBase });
}

function startLocalAppServer(context) {
  return new Promise((resolve, reject) => {
    const route = `/mcp/${randomBytes(24).toString("hex")}`;
    const server = http.createServer((req, res) => {
      if (req.url !== route) { res.writeHead(404); res.end(); return; }
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
        if (body.length > BODY_LIMIT) req.destroy();
      });
      req.on("end", async () => {
        try {
          const answer = await handleMcpRequest({ method: req.method, path: "/mcp", headers: req.headers, body }, context);
          res.writeHead(answer.status, answer.headers);
          res.end(answer.body);
        } catch (error) {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: String(error?.message ?? error) }));
        }
      });
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.unref();
      resolve({ url: `http://127.0.0.1:${port}${route}`, close: () => server.close() });
    });
  });
}

/**
 * Computer History for local Claude Code or Codex turns: one server for the app's life, with one secret route per
 * chat, so every call knows which chat is asking and reads only what the person allowed that chat to read.
 * `urlFor(chatId, title)` answers that chat's route. `ask({ chatId, chatTitle })` asks the person the first time.
 * `workspaceAllows()` says whether the workspace has Computer history on; while it is off, reads are refused.
 */
function startLocalHistoryServer({ history, ask, workspaceAllows = () => true }) {
  return new Promise((resolve, reject) => {
    const secret = randomBytes(24).toString("hex");
    const routes = new Map();
    const byChat = new Map();
    const server = http.createServer((req, res) => {
      const chat = routes.get(req.url);
      if (!chat) { res.writeHead(404); res.end(); return; }
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
        if (body.length > BODY_LIMIT) req.destroy();
      });
      req.on("end", async () => {
        try {
          const answer = await handleMcpRequest({ method: req.method, path: "/mcp", headers: req.headers, body }, { tools: historyTools, history, chatId: chat.chatId, chatTitle: chat.title, ask, workspaceAllows });
          res.writeHead(answer.status, answer.headers);
          res.end(answer.body);
        } catch (error) {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: String(error?.message ?? error) }));
        }
      });
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.unref();
      const urlFor = (chatId, title = "") => {
        let route = byChat.get(chatId);
        if (!route) { route = `/mcp/${secret}/${randomBytes(16).toString("hex")}`; byChat.set(chatId, route); }
        routes.set(route, { chatId, title });
        return `http://127.0.0.1:${port}${route}`;
      };
      resolve({ urlFor, close: () => server.close() });
    });
  });
}

/**
 * The Mac plugins (Meetings, WeChat, CRM) for local Claude Code or Codex turns: one server for the app's life, on a
 * loopback port, with one secret route per chat. A turn gets its chat's route in PLUGINS_ENV, so the plugins' own
 * `sky mac plugin-mcp` servers answer here instead of round-tripping through the This Mac relay.
 * `contextFor(chatId)` answers `{ host, confirm, isActive }` for that chat now, or null when it may not call.
 * `urlFor(chatId)` answers the chat's route; `forget(chatId)` retires it.
 */
function startLocalPluginServer({ contextFor }) {
  return new Promise((resolve, reject) => {
    const secret = randomBytes(24).toString("hex");
    const routes = new Map();
    const byChat = new Map();
    const server = http.createServer((req, res) => {
      const chatId = routes.get(req.url);
      if (!chatId) { res.writeHead(404); res.end(); return; }
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
        if (body.length > BODY_LIMIT) req.destroy();
      });
      req.on("end", async () => {
        try {
          const context = contextFor(chatId);
          const isActive = () => !req.aborted && !res.destroyed && routes.get(req.url) === chatId && (context?.isActive?.() ?? false);
          const answer = await handleMcpRequest({ method: req.method, path: "/mcp", headers: req.headers, body }, { tools: pluginTools, host: context?.host ?? null, confirm: context?.confirm ?? (async () => false), isActive });
          res.writeHead(answer.status, answer.headers);
          res.end(answer.body);
        } catch (error) {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: String(error?.message ?? error) }));
        }
      });
    });
    server.requestTimeout = 0;
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.unref();
      const urlFor = (chatId) => {
        let route = byChat.get(chatId);
        if (!route) { route = `/mcp/${secret}/${randomBytes(16).toString("hex")}`; byChat.set(chatId, route); routes.set(route, chatId); }
        return `http://127.0.0.1:${port}${route}`;
      };
      const forget = (chatId) => {
        const route = byChat.get(chatId);
        if (route) routes.delete(route);
        byChat.delete(chatId);
      };
      resolve({ urlFor, forget, close: () => server.close() });
    });
  });
}

/** The CLI arguments that give one local turn the screen server at `screenUrl`, the browser server at
 *  `browserUrl`, the reminders server at `remindersUrl`, Computer History at `historyUrl` and the permissions server
 *  at `permissionsUrl` and the results server at `resultsUrl`, any of which may be absent. */
function screenServerArgs(agent, screenUrl, browserUrl = null, remindersUrl = null, historyUrl = null, permissionsUrl = null, resultsUrl = null) {
  const servers = [[SERVER_NAME, screenUrl], [BROWSER_SERVER_NAME, browserUrl], [REMINDERS_SERVER_NAME, remindersUrl], [HISTORY_SERVER_NAME, historyUrl], [PERMISSIONS_SERVER_NAME, permissionsUrl], [RESULTS_SERVER_NAME, resultsUrl]].filter(([, url]) => url);
  if (!servers.length) return [];
  if (agent === "codex") {
    // The person answers per site or app inside the tools, so Codex itself never holds a call for approval.
    return servers.flatMap(([name, url]) => {
      const key = `mcp_servers.${name.replace("-", "_")}`;
      return ["-c", `${key}.url=${JSON.stringify(url)}`, "-c", `${key}.default_tools_approval_mode="approve"`, "-c", `${key}.tool_timeout_sec=${TOOL_TIMEOUT_SECONDS}`];
    });
  }
  return [
    "--mcp-config", JSON.stringify({ mcpServers: Object.fromEntries(servers.map(([name, url]) => [name, { type: "http", url }])) }),
    "--allowedTools", servers.map(([name]) => `mcp__${name}`).join(","),
  ];
}

module.exports = { startLocalScreenServer, startLocalBrowserServer, startLocalRemindersServer, startLocalPermissionsServer, PERMISSIONS_SERVER_NAME, startLocalResultsServer, RESULTS_SERVER_NAME, startLocalHistoryServer, startLocalPluginServer, screenServerArgs, SERVER_NAME, BROWSER_SERVER_NAME, REMINDERS_SERVER_NAME, HISTORY_SERVER_NAME, PLUGINS_ENV, SCREEN_ENV };
