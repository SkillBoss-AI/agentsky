#!/usr/bin/env node
// The core journey of AgentSky for Mac, end to end against a running app and the live platform:
// a chat on this Mac, its model switch, its sync to the web, a message sent from another device that
// runs on this Mac, a move to the cloud that can be stopped, and a cloud chat. Run it before every
// release (it is the release gate) and after every web deploy.
//
//   1. Start the build under test with a debugging port, its own profile and a clean environment (as Finder starts it,
//      so nothing from the shell — a Claude Code session in particular — leaks into the agents it runs). A released
//      build outside /Applications moves itself there unless the profile's settings.json has
//      "moveToApplicationsDeclined": true. Sign the profile in to a test account first.
//      Set "cloudWhenNeeded": false in that profile: this journey explicitly moves its own chat later;
//      low disk or memory must not move the first local turn while its continuation is being observed.
//        env -i HOME="$HOME" USER="$USER" SHELL=/bin/zsh TMPDIR="$TMPDIR" PATH=/usr/bin:/bin:/usr/sbin:/sbin \
//          AgentSky.app/Contents/MacOS/AgentSky \
//          --user-data-dir="$HOME/Library/Application Support/AgentSky E2E" --remote-debugging-port=9338
//   2. AGENTSKY_TOKEN=<that account's key> node e2e/core-journey.mjs
//
// It costs a few cents of the test account's credits (one move to the cloud and one cloud reply) and
// leaves its chats titled "E2E journey …"; each step prints PASS or FAIL with what it saw, and the exit
// code is the number of failed steps.

const CDP = `http://127.0.0.1:${process.env.CDP_PORT ?? "9338"}`;
const API = process.env.AGENTSKY_API ?? "https://api.agentsky.dev/v1";
const TOKEN = process.env.AGENTSKY_TOKEN;
const RUN = `E2E journey ${new Date().toISOString().slice(0, 16)}`;
const results = [];

if (!TOKEN) {
  console.error("Set AGENTSKY_TOKEN to the test account's key (the account the app is signed in to).");
  process.exit(2);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function page() {
  const targets = await (await fetch(`${CDP}/json/list`)).json();
  const target = targets.find((entry) => entry.type === "page" && entry.url.includes("index.html"));
  if (!target) throw new Error(`no app window on ${CDP}; start the app with --remote-debugging-port`);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve, { once: true }); ws.addEventListener("error", reject, { once: true }); });
  let id = 0;
  const waiting = new Map();
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message); waiting.delete(message.id); }
  });
  const evaluate = async (expression) => {
    id += 1;
    const sent = id;
    const answer = await new Promise((resolve) => { waiting.set(sent, resolve); ws.send(JSON.stringify({ id: sent, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } })); });
    if (answer.result?.exceptionDetails) throw new Error(answer.result.exceptionDetails.exception?.description ?? answer.result.exceptionDetails.text);
    return answer.result?.result?.value;
  };
  return { evaluate, close: () => ws.close() };
}

/** A bridge call in the app, unwrapped as the interface unwraps it. */
const bridge = (app, group, call, payload) => app.evaluate(`window.agentsky.${group}.${call}(${JSON.stringify(payload ?? {})}).then((answer) => { if (!answer.ok) throw new Error(answer.error?.message ?? "refused"); return answer.value; })`);

async function api(method, path, body) {
  const response = await fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!response.ok) throw Object.assign(new Error(`${method} ${path} → ${response.status} ${text.slice(0, 200)}`), { status: response.status, body: json });
  return json;
}

async function until(what, check, { timeoutMs = 120_000, everyMs = 2_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await check().catch((error) => ({ error: error.message }));
    if (last && !last.error && last !== false) return last;
    await sleep(everyMs);
  }
  throw new Error(`${what}: not within ${Math.round(timeoutMs / 1000)}s (last: ${JSON.stringify(last)?.slice(0, 200)})`);
}

async function step(name, run) {
  const started = Date.now();
  try {
    const seen = await run();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}  (${Math.round((Date.now() - started) / 1000)}s)${seen ? `  ${seen}` : ""}`);
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`FAIL  ${name}  (${Math.round((Date.now() - started) / 1000)}s)  ${error.message}`);
  }
}

const localHistory = (app, chatId) => bridge(app, "local", "open", { chatId });
const agentText = (event) => event.text ?? event.content?.map((part) => part.text ?? "").join("") ?? "";
const lastAgentText = (events) => agentText([...(events ?? [])].reverse().find((event) => event.type === "agent.message") ?? {});

const app = await page();
const chatId = `${Date.now()}-e2e`;
let mirrorSessionId = null;

await step("a chat on this Mac answers, free", async () => {
  const folder = await bridge(app, "local", "defaultFolder");
  await bridge(app, "local", "start", { chatId, agent: "claude_code", folder, picked: true, text: `${RUN}: reply with only the word marmalade.`, cliSessionId: null, model: "claude-sonnet-5-5", effort: "low" });
  const history = await until("the local reply", async () => {
    const opened = await localHistory(app, chatId);
    return /marmalade/i.test(lastAgentText(opened.events)) ? opened : false;
  });
  return `reply: ${lastAgentText(history.events).slice(0, 40)}`;
});

await step("the next turn runs on the model picked in the chat", async () => {
  await bridge(app, "local", "engine", { chatId, model: "claude-opus-5-5", effort: "high" });
  const chats = await bridge(app, "local", "list");
  const entry = chats.find((chat) => chat.chatId === chatId);
  await bridge(app, "local", "start", { chatId, agent: "claude_code", folder: entry.folder, text: "Reply with only the exact model id you are running as.", cliSessionId: entry.cliSessionId });
  const reply = await until("the model reply", async () => {
    const text = lastAgentText((await localHistory(app, chatId)).events);
    return /claude-opus/i.test(text) ? text : false;
  });
  return reply.trim().slice(0, 40);
});

await step("the chat syncs to the web", async () => {
  const sync = await bridge(app, "localSync", "status");
  if (!sync.enabled) await bridge(app, "localSync", "configure", { workspace: sync.workspace, enabled: true });
  await bridge(app, "localSync", "syncNow");
  const chats = await bridge(app, "local", "list");
  const entry = chats.find((chat) => chat.chatId === chatId);
  const synced = await until("the synced copy", async () => {
    const status = await bridge(app, "localSync", "thread", { chatId: entry.chatId }).catch(() => null);
    return status?.sessionId ? status : false;
  }, { timeoutMs: 90_000 });
  mirrorSessionId = synced.sessionId;
  await until("the first Mac reply in the synced copy", async () => {
    const events = await api("GET", `/sessions/${encodeURIComponent(mirrorSessionId)}/events?limit=50`);
    return (events.data ?? events.events ?? []).some((event) => event.type === "agent.message" && /marmalade/i.test(agentText(event)));
  }, { timeoutMs: 90_000 });
  return mirrorSessionId;
});

await step("a message sent from another device runs on this Mac", async () => {
  if (!mirrorSessionId) throw new Error("no synced copy (previous step failed)");
  const answer = await api("POST", "/desktop/turns", { session_id: mirrorSessionId, text: "From my phone: reply with only the word lemonade.", request_id: `${chatId}-phone` });
  if (answer.accepted !== true) throw new Error(`not accepted: ${JSON.stringify(answer)}`);
  await until("the Mac's reply to the phone", async () => /lemonade/i.test(lastAgentText((await localHistory(app, chatId)).events)));
  return `ran on ${answer.machine}`;
});

await step("a teammate-shaped refusal sends nothing to this Mac", async () => {
  const answer = await api("POST", "/desktop/turns", { session_id: "sess_not_a_mac_chat_e2e", text: "x", request_id: `${chatId}-none` });
  if (answer.accepted !== false) throw new Error(`accepted a chat that is not a Mac chat: ${JSON.stringify(answer)}`);
  return answer.reason;
});

let liftedThread = null;
await step("the chat moves to the cloud and keeps going there", async () => {
  const lifted = await bridge(app, "local", "lift", { chatId });
  liftedThread = lifted;
  if (!lifted?.sessionId) throw new Error(`no cloud session: ${JSON.stringify(lifted)}`);
  await until("the cloud's first turn", async () => {
    const events = await api("GET", `/sessions/${encodeURIComponent(lifted.sessionId)}/events?limit=50`);
    return (events.data ?? events.events ?? []).some((event) => event.type === "agent.message" || event.type === "session.status_running");
  }, { timeoutMs: 180_000 });
  return `moved → ${lifted.sessionId}`;
});

await step("Stop ends the moved run, so it stops costing credits", async () => {
  if (!liftedThread?.threadId) throw new Error("nothing moved (previous step failed)");
  await bridge(app, "sessions", "interrupt", { chatId: liftedThread.threadId });
  const idle = await until("the cloud session to stop", async () => {
    const session = await api("GET", `/sessions/${encodeURIComponent(liftedThread.sessionId)}`);
    const status = session.session?.status ?? session.status;
    return status && status !== "running" ? status : false;
  }, { timeoutMs: 60_000 });
  return `status ${idle}`;
});

await step("a cloud chat answers", async () => {
  const agents = (await api("GET", "/agents")).agents ?? [];
  const agent = process.env.E2E_CLOUD_AGENT ?? agents.find((entry) => !entry.archived && /hermes/i.test(entry.agentType ?? entry.name))?.id;
  if (!agent) throw new Error("no Hermes agent on the test account; set E2E_CLOUD_AGENT to an agent_… id");
  const created = await api("POST", "/sessions", { agent, title: `${RUN} cloud`, initial_events: [{ type: "user.message", content: [{ type: "text", text: "Reply with only the word pong." }] }] });
  const sessionId = created.session?.id ?? created.id;
  await until("the cloud reply", async () => {
    const events = await api("GET", `/sessions/${encodeURIComponent(sessionId)}/events?limit=50`);
    return (events.data ?? events.events ?? []).some((event) => event.type === "agent.message" && /pong/i.test(JSON.stringify(event)));
  }, { timeoutMs: 180_000 });
  return sessionId;
});

app.close();
const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed}/${results.length} steps passed`);
process.exit(failed);
