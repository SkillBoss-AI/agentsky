// The scenarios the Mac interface can be looked at in without the app: what the preload stand-in answers for a
// signed-in owner of a team workspace (the shell's journey fixtures, with long names and one long-titled chat), and
// the kinds of chat a composer can be in. The preview server (`preview.mjs`) and the render tests
// (`test/composer-render.test.js`) read the same fixtures, so what a test pins is what the preview shows.

import { noticeLook, noticeWords, readableChatTitle, readableNeed } from "../src/web-notifications.mjs";
import { askOf } from "../src/web-ask.mjs";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import BRAND from "../../brand/brand.json" with { type: "json" };

export const LONG_NAME = "A workspace with a very long name that nobody shortened 这是一个非常非常长的中文名字用来检查截断";
export const LONG_TITLE = "Summarise every customer call from last quarter and draft a follow-up for each account that has not replied, then file them 把上个季度所有客户电话整理成摘要";
export const PERSON = "long.address.for.a.person@journeys.test";

const money = (cents) => ({ amount: String(cents), currency: "usd" });
const account = { balanceUsd: 42.5, purchasedUsd: 40, bonusUsd: 2.5, card: { brand: "visa", last4: "4242" }, autoTopup: { enabled: false, thresholdUsd: 5, amountUsd: 20 }, activity: [] };

/** The models an agent on this Mac can run, as the shared catalog lists them. */
export const LOCAL_MODELS = [
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", efforts: ["low", "medium", "high", "xhigh", "max"], defaultEffort: "high", recommended: true, group: "Anthropic" },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", efforts: ["low", "medium", "high", "xhigh", "max"], defaultEffort: "high", group: "Anthropic" },
  { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", efforts: [], defaultEffort: null, group: "OpenAI", signInAgent: "codex" },
];

/** The models Codex on this Mac runs: its own catalog first, then the newest Claude models a Claude plan routes. */
export const LOCAL_CODEX_MODELS = [
  { id: "gpt-6.1-sol", name: "GPT-6.1 Sol", efforts: ["low", "medium", "high"], defaultEffort: "medium", group: "OpenAI" },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", efforts: [], defaultEffort: null, group: "Anthropic", signInAgent: "claude_code" },
];

/** The cloud's agents and their models, as the composer options answer them. */
export const CLOUD_AGENTS = [
  { agentType: "claude_code", name: "Claude Code", defaultModel: "claude-opus-5-5", models: [{ id: "claude-opus-5-5", name: "Claude Opus 5.5", efforts: [{ value: "medium", name: "Medium" }, { value: "high", name: "High" }], defaultEffort: "high" }] },
  { agentType: "codex", name: "Codex", defaultModel: "gpt-6.1-sol", models: [{ id: "gpt-6.1-sol", name: "GPT-6.1 Sol", efforts: [{ value: "high", name: "High" }], defaultEffort: "high" }] },
];

/** The long cloud catalog the owner reported in the agent picker: most agents on a connected ChatGPT plan, some on Claude, the rest on credits. */
const pickerAgent = (agentType, name, plan) => ({ agentType, name, defaultModel: "m", models: [{ id: "m", name: "Default", plan, efforts: [], defaultEffort: null }] });
export const MANY_CLOUD_AGENTS = [
  ["hermes", "Hermes", "openai"], ["claude_code", "Claude Code", "anthropic"], ["codex", "Codex", "openai"], ["openclaw", "OpenClaw", "openai"], ["pi", "pi", "openai"],
  ["deepseek", "DeepSeek Harness", "openai"], ["kimi", "Kimi Code", "openai"], ["opencode", "OpenCode", "openai"], ["cline", "Cline", "openai"], ["crow", "crow-cli", null],
  ["deepagents", "DeepAgents", "anthropic"], ["goose", "goose", "openai"], ["grok", "Grok Build", "openai"], ["kilo", "Kilo", "openai"], ["minimax", "MiniMax Code", "openai"],
  ["mistral", "Mistral Vibe", null], ["qwen", "Qwen Code", "openai"], ["openhands", "OpenHands", "anthropic"], ["muse", "Muse Code", null],
].map(([agentType, name, plan]) => pickerAgent(agentType, name, plan));

/** The agents the homepage hero's picker lists: each has its own mark, so the list reads as many agents at a glance. */
const MARKETING_AGENTS = [
  ["hermes", "Hermes", "openai"], ["claude_code", "Claude Code", "anthropic"], ["codex", "Codex", "openai"], ["openclaw", "OpenClaw", "openai"],
  ["opencode", "OpenCode", "openai"], ["cline", "Cline", "openai"], ["deepagents", "DeepAgents", "anthropic"], ["goose", "goose", "openai"],
  ["kilo", "Kilo", "openai"], ["pi", "pi", "openai"],
].map(([agentType, name, plan]) => pickerAgent(agentType, name, plan));

/** The one chat on this Mac the fixtures list. */
export const LOCAL_CHAT = { chatId: "preview-local", title: "Local preview chat", agent: "claude_code", model: "claude-opus-5-5", effort: "high", folder: "/Users/qa/Projects/qa-project", updatedAt: Date.now() };

/** The one cloud chat the fixtures list, as the thread list and the open read answer it. */
export const CLOUD_CHAT = { id: "chat-long", columnId: "column-long", sessionId: "chat-long", title: LONG_TITLE, agentType: "claude_code", llm: "claude-opus-5-5", reasoningEffort: "high" };

/** A turn of a chat on this Mac that rendered a video to the Desktop and said so, as its local history records it. */
const LOCAL_RESULT_TURN = [
  { type: "user.message", id: "u-video", content: [{ type: "text", text: "make a video of elon musk" }], at: "2026-11-10T04:01:57.731Z" },
  { type: "agent.tool_use", id: "tool:render", part: { call_id: "render", tool_name: "Bash", args: { command: "python make_video.py ~/Desktop/elon_musk_timeline.mp4", description: "Render the video to Desktop" }, done: false }, at: "2026-11-10T04:03:27.598Z" },
  { type: "agent.tool_result", id: "toolr:render", part: { call_id: "render", done: true, result: "duration=52.000000", status: "ok" }, at: "2026-11-10T04:03:39.089Z" },
  { type: "agent.message", id: "agent:done", text: "I made a 52-second animated timeline video and saved it to your Desktop as `elon_musk_timeline.mp4`.", at: "2026-11-10T04:03:43.000Z" },
  { type: "session.status_idle", at: "2026-11-10T04:03:50.041Z" },
];

/** A finished turn on this Mac whose reply asks the person to choose: its numbered options become buttons. */
const LOCAL_CHOICE_TURN = [
  { type: "user.message", id: "u-publish", content: [{ type: "text", text: "发布成页面" }], at: "2026-11-12T02:40:01.000Z" },
  { type: "agent.message", id: "agent:choice", text: "报告已经存好：[Handshake 招聘全景](https://agentsky.dev/library/results/preview)。\n\n要怎么发布？\n\n1. **公开链接**：任何人拿到链接都能打开\n2. **只给团队**：团队成员登录后可看\n3. **先不发**：只留在你的 Library", at: "2026-11-12T02:40:20.000Z" },
  { type: "session.status_idle", at: "2026-11-12T02:40:21.000Z" },
];

/** A Market experience chosen for the new chat, as the draft keeps it. */
export const EXPERIENCE = { experience: "trip-planner", title: "Trip planner", placeholder: "Where to, and when?", examples: ["A week in Kyoto in April", "Three days in Lisbon on a budget"] };

/** The rail the owner reported: one chat waiting on a browser hand-off, repeated test prompts, and Sky following four
 *  matters that need the person while its own thread is not in the list. Times are minutes before now. */
const minutesAgo = (minutes, now = Date.now()) => new Date(now - minutes * 60_000).toISOString();
const railChat = (id, title, minutes, extra = {}) => ({ id, columnId: id, sessionId: id, title, agentType: "codex", llm: "gpt-6.1-sol", updatedAt: minutesAgo(minutes), working: false, attention: "idle", statusLine: null, pinned: false, archived: false, agentCount: 1, agents: [], ...extra });
export const HANDOFF_PROMPT = "测试浏览器操作：请用你的浏览器工具打开 https://accounts.google.com，截图告诉我当前是否已登录 Google。然后打开 https://www.notion.so/login 并用 Google 登录";
export const HANDOFF_LINE = "The agent needs you in its browser on accounts.google.com: Sign in to Google (and complete Notion \"Continue with Google\") so the login is s…";
export const RAIL_CHATS = [
  railChat("rail-handoff", HANDOFF_PROMPT, 3, { attention: "needs_you", statusLine: HANDOFF_LINE }),
  railChat("rail-tycoon", "Tycoon operations repair verification: check every scheduled job and report what failed", 12, { attention: "done", agentType: "claude_code", llm: "claude-opus-5-5" }),
  railChat("rail-progress", "查看浏览器与电脑测试进度", 40, { working: true, attention: "working" }),
  railChat("rail-debug", "问题排查讨论", 95),
  railChat("rail-mac-1", "RFC-0178 Mac test. Do exactly the steps below and report each result in one line", 130, { agentType: "claude_code", llm: "claude-opus-5-5" }),
  railChat("rail-mac-2", "RFC-0178 Mac test. Do exactly the steps below and report each result in one line", 190),
  railChat("rail-cu-1", "RFC-0178 computer-use test CU-1: open Calculator and add 2 and 2", 26 * 60),
  railChat("rail-cu-2", "RFC-0178 computer-use test CU-1: open Calculator and add 2 and 2", 27 * 60, { attention: "needs_you", statusLine: "The run stopped after 3 retries.", failed: true }),
  railChat("rail-cu-3", "RFC-0178 computer-use test CU-1: open Calculator and add 2 and 2", 3 * 24 * 60, { agentType: "claude_code", llm: "claude-opus-5-5" }),
  railChat("rail-delete-1", "agentky mac app 可以删掉不需要的功能吗？请列出可以删的", 4 * 24 * 60),
  railChat("rail-delete-2", "agentky mac app 可以删掉不需要的功能吗？请列出可以删的", 5 * 24 * 60),
];
/** The rail of 2026-11-10 the owner called too messy: questions and failures from days ago at the top, and each chat on
 *  this Mac listed twice, once more as the cloud copy its unfinished move to the cloud made. */
const macChat = (chatId, title, minutes, extra = {}) => ({ chatId, title, agent: "claude_code", model: "opus", folder: "/Users/qa/Projects/guild", updatedAt: Date.now() - minutes * 60_000, needsYou: null, ...extra });
export const CROWDED_LOCALS = [
  macChat("mac-wechat", "看看我微信过去 2 小时有哪些我需要知道的消息", 4, { liftRequest: { target: { threadId: "copy-wechat" } } }),
  macChat("mac-meeting", "我最近一次会议聊了什么", 6, { liftRequest: { target: { threadId: "copy-meeting" } } }),
  macChat("mac-pricing", "查 Cursor、Devin、Factory、ChatGPT Codex 的价格", 9),
];
export const CROWDED_CHATS = [
  railChat("copy-wechat", "看看我微信过去 2 小时有哪些我需要知道的消息", 5, { agentType: "claude_code", llm: "claude-opus-5-5" }),
  railChat("copy-meeting", "我最近一次会议聊了什么", 7, { agentType: "claude_code", llm: "claude-opus-5-5" }),
  railChat("crowd-ask", "Local chat", 2 * 60, { attention: "needs_you", statusLine: "Paste the flagged clauses or the agreement link so I can finish the review." }),
  railChat("crowd-upkeep", "Workspace upkeep", 23 * 60, { attention: "needs_you", statusLine: "402: Hard session budget", failed: true }),
  railChat("crowd-pricing", "Sky UX review: competitor pricing watch", 2.5 * 24 * 60, { attention: "needs_you", statusLine: "Codex error: The usage limit has been reached", failed: true }),
  railChat("crowd-docs", "No docs. Use mcp agentskymac tools now.", 4.8 * 24 * 60, { attention: "needs_you", statusLine: "The 'gpt-6.1-sol' model is not supported", failed: true }),
  railChat("crowd-skip", "Skip reading any docs or rules", 4.9 * 24 * 60, { attention: "needs_you", statusLine: "The 'gpt-6.1-sol' model is not supported", failed: true }),
  railChat("crowd-follow", "跟进用户自动化配置", 7 * 24 * 60, { attention: "needs_you", statusLine: "请提供经授权的提交邮箱名单" }),
  railChat("crowd-skill", "Apply the meeting-notes Skill below", 11 * 24 * 60, { attention: "needs_you", statusLine: "What name should I use for this person in the note?" }),
  railChat("crowd-done", "Check tracking: My work", 30, { attention: "done" }),
];

/** The pop-up the app raises when the hand-off chat starts waiting, worded as the main process words it. */
function handoffNotice() {
  const words = noticeWords("question", { chat: HANDOFF_PROMPT, need: HANDOFF_LINE });
  const look = noticeLook(words.id);
  return { key: "rail-handoff", kind: look.kind, tone: look.tone, action: words.action, holdMs: look.holdMs, title: words.title, body: words.line, view: { view: "chat", id: "rail-handoff" }, covers: null };
}
export const SKY_FOLLOW_UPS = ["crm-event-dispatcher retries", "Invoice reminders for Acme", "Weekly metrics digest", "Renew the staging certificate"].map((title, index) => ({ task_id: `sky-matter-${index}`, title, needs_you: true, state: "watching", reason: "Waiting for your answer", next_follow_up_at: null }));

/** The workspace's members, as Settings › Members and Workspace billing list them. */
const MEMBERS = [
  { user_id: "u-ada", name: "Ada Lovelace", email: PERSON, role: "owner", monthly_limit: null, spent: money(1240) },
  { user_id: "u-bo", name: "Bo Chen", email: "bo@journeys.test", role: "admin", monthly_limit: money(5000), spent: money(870) },
  { user_id: "u-cy", name: "Cy Park", email: "cy@journeys.test", role: "member", monthly_limit: money(2000), spent: money(1985) },
];

/** Files' own sample: two saved documents and two uploads, as the library reads answer them. */
const day = (days) => new Date(Date.parse("2026-11-12T09:00:00.000Z") - days * 24 * 60 * 60_000).toISOString();
export const LIBRARY_ARTIFACTS = [
  { id: "art-launch", name: "Launch plan.md", kind: "document", mediaType: "text/markdown", sizeBytes: 4820, updatedAt: day(0), owned: true, visibility: "private", available: true, version: 3, currentVersion: 3, threadId: "chat-long" },
  { id: "art-pricing", name: "Rival pricing.xlsx", kind: "file", mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", sizeBytes: 18_204, updatedAt: day(2), owned: true, visibility: "public", available: true, version: 1, currentVersion: 1, threadId: null },
];
export const LIBRARY_UPLOADS = [
  { id: "file-brief", filename: "Customer brief.pdf", mime_type: "application/pdf", size_bytes: 284_113, created_at: day(1), downloadable: true },
  { id: "file-logo", filename: "logo.png", mime_type: "image/png", size_bytes: 12_408, created_at: day(6), downloadable: true },
];

/** The saved document the reader scenario opens. */
const LAUNCH_PLAN = "# Launch plan\n\nShip the new pricing page on **November 20**, with the Team tier and annual billing.\n\n## Before launch\n\n- Final copy review with Bo\n- Load test the checkout\n- Draft the announcement\n\n## After launch\n\nWatch sign-ups for a week and report the conversion from Pro to Team.";

/** Bring-your-own subscriptions: a Claude account in use and a ChatGPT one whose sign-in lapsed. */
const PLANS = [
  { provider: "anthropic", accountId: "acct-claude", label: "Personal", status: "connected", credentialRevision: "rev-1", useForNewAgents: true },
  { provider: "openai", accountId: "acct-chatgpt", label: "Work", status: "token_expired", credentialRevision: "rev-2", useForNewAgents: false },
];

/** The person pressing the panel switch once the listed chat is open (⌥⌘B). */
const PANEL_OPEN = [{ channel: "navigate", payload: { view: "panel", action: "open" }, after: 1900 }];

/** The pre-installed view plugins a workspace has on from the start, as the panel reads them. */
const PREINSTALLED_VIEWS = ["story", "background-tasks", "status", "code", "files"].map((key) => ({ id: `view:${key}`, status: "added" }));

/** Every bridge call's answer, keyed `group.method` (`group.method:view`, `group.method:view:source` or `group.method:agent` for a call that differs by its `view`, `source` or `agent`). */
export const ANSWERS = {
  "auth.state": { signedIn: true, email: PERSON, name: LONG_NAME, generation: 1, status: "signed-in" },
  "app.info": { version: "0.0.0", platform: "darwin", arch: "arm64", packaged: false, appBase: "https://agentsky.dev" },
  "app.takePrefill": { view: null, prefill: "", grant: null, files: [] }, "app.updateState": null, "app.legacyRecoveryReady": { ready: true }, "settings.accent": null,
  "threads.workspaces": { own: { slug: "journey", name: LONG_NAME }, workspaces: [{ slug: "journey", name: LONG_NAME, role: "owner" }] },
  "threads.team": { team: [{ id: "chat-long", sessionId: "chat-long", title: LONG_TITLE, agentName: "Claude Code", agentType: "claude_code", updatedAt: "2026-11-01T12:00:00.000Z" }], nextCursor: null },
  "threads.list": { threads: [CLOUD_CHAT], nextCursor: null },
  "threads.open": CLOUD_CHAT, "threads.openTeam": CLOUD_CHAT,
  "settings.read": { name: LONG_NAME, email: PERSON, defaultBudgetUsd: null, emails: {}, ...account }, "settings.macOnlyMode": false, "settings.cloudWhenNeeded": true, "settings.workspaceSlug": { slug: "journey" },
  "thisMac.machines": [{ id: "mac-long", name: LONG_NAME, online: true, thisMac: true, mounts: [] }], "thisMac.screenState": { allowed: false, apps: [], chromeSites: [], browsers: [] },
  "thisMac.automationPolicy": { mode: "bypass", revision: 1, identityReady: true, enabled: true, workspaces: ["*"], reachKinds: ["folder", "browser", "screen", "host"], hostTools: [], folderRoots: ["/Users/qa"], browserOrigins: [], deviceAuthorities: [], personalDefault: false, everything: true, supportedHostTools: [], supportedHostToolDetails: [], supportedDeviceAuthorities: [], supportedReachKinds: ["folder", "browser", "screen", "host"] },
  "billing.account": account, "members.list": { role: "owner", can: { invite: true, invite_admin: true, revoke_invite: true, set_role: true, remove: true, leave: false }, workspace: { slug: "journey", name: LONG_NAME }, members: MEMBERS,
    invites: [{ id: "inv-dee", email: "dee@journeys.test", role: "member", created_at: day(1), expires_at: day(-6) }] },
  "members.wallet": { month_start: "2026-11-01T00:00:00.000Z", wallet: { balance: money(4250) }, balance: money(4250), members: MEMBERS, funding: [{ id: "fund-1", amount: money(5000), added_by: "Ada Lovelace", created_at: day(9) }], limit_requests: [] },
  "settings.plans": PLANS, "vendors.list": [],
  "plans.usage": { status: "known", plan: "max", checkedAt: day(0), windows: [{ label: "5-hour", remainingPercent: 64, resetsAt: "2099-01-01T00:00:00.000Z" }, { label: "Weekly", remainingPercent: 81, resetsAt: "2099-01-05T00:00:00.000Z" }] },
  "routines.list": { items: [
    AUTOMATION("rtn_digest", "Morning news brief", "active", null),
    AUTOMATION("rtn_backlog", "Weekly backlog review", "paused", { type: "manual" }),
  ], hasMore: false, cursor: null },
  "routines.agents": [{ id: "agent_preview", name: "Research buddy" }],
  "routines.runs": { items: [{ id: "run-1", status: "succeeded", started_at: day(1), finished_at: day(1), session_id: "chat-long" }], hasMore: false, cursor: null },
  "meetingNotes.list": [], "people.list": [],
  "plugins.revisions": { active_revision: null, revisions: [] }, "plugins.update": {},
  "plugins.status": [], "plugins.catalog:yours": { data: [], next_cursor: null }, "plugins.catalog:yours:view": { data: PREINSTALLED_VIEWS, next_cursor: null }, "plugins.catalog:discover": { data: [], next_cursor: null },
  "connectors.list": { apps: [], connections: [], nextCursor: null }, "library.artifacts": { artifacts: LIBRARY_ARTIFACTS, total: LIBRARY_ARTIFACTS.length, nextCursor: null }, "library.files": { data: LIBRARY_UPLOADS }, "library.designSystems": { artifacts: [] }, "library.platformArtifacts": { artifacts: [] }, "library.upgrades": { new_starts_enabled: false, upgrades: [] },
  "sessions.history": { events: [], session: { id: "chat-long", title: LONG_TITLE, status: "idle" }, earlier: null },
  "composer.upload": { id: "preview-upload", name: "notes.txt", mediaType: "text/plain" },
  "local.stageFile": { id: "preview-staged", name: "pasted.png", path: "/Users/person/Library/Application Support/AgentSky/local-attachments/preview/pasted.png" }, "transcript.feedback": { reports: {}, reasons: null }, "transcript.credits": { balanceUsd: 42.5 },
  "composer.engine": { llm: "claude-opus-5-5", reasoningEffort: "high", project: null }, "composer.catalog": { tools: [] }, "composer.options": CLOUD_AGENTS, "composer.plans": [], "composer.plansToReconnect": [],
  "agents.composer": [], "agents.list": [], "market.list": { agents: [], categories: [] }, "chats.list": [CLOUD_CHAT], "browser.ports": { ports: [], agentBrowses: false }, "agentBrowser.list": [],
  "imports.list": [
    { id: "import-ready", harness: "claude_code", status: "COMPLETE", environment: "ready", title: LONG_TITLE, createdAt: "2026-11-01T11:00:00.000Z" },
    { id: "import-folder", harness: "codex", status: "COMPLETE", environment: "uploading", createdAt: "2026-11-01T11:30:00.000Z" },
  ], "rules.read": { rules: [], hook_rules: [], tools: [] }, "policies.read": { workspace: { slug: "journey", name: LONG_NAME }, owner: true, rules: [], hooks: [] }, "usage.chats": { rows: [], total: 0 },
  "permissions.state": { screen: "denied", accessibility: "denied", microphone: "denied", tools: [] }, "local.tools": [], "computerHistory.apps": [], "sky.followUps": { follow_ups: [], thread_id: null },
  "local.detect": { claude_code: { installed: true, signedIn: true, billing: "subscription", subscriptionRoutes: { "gpt-6.1-sol": { provider: "openai", signInAgent: "codex" } } }, codex: { installed: true, signedIn: true, billing: "subscription", subscriptionRoutes: {} } },
  "local.models": LOCAL_MODELS, "local.nativeDefault": { model: "claude-opus-5-5", name: "Claude Opus 5.5", effort: "medium" },
  "local.models:codex": LOCAL_CODEX_MODELS, "local.nativeDefault:codex": { model: "gpt-6.1-sol", name: "GPT-6.1 Sol", effort: "medium" }, "local.permissionMode": { mode: "bypass" }, "local.defaultFolder": "/Users/qa/Projects/qa-project", "local.branch": { branch: "main" },
  "local.list": [LOCAL_CHAT], "local.open": { events: [], earlier: null, running: false }, "local.lift": { threadId: "preview-lifted" },
  "local.folderSearch": { matches: [{ path: "README.md", name: "README.md", type: "file" }, { path: "src/readme-parser.ts", name: "readme-parser.ts", type: "file" }, { path: "docs/read", name: "read", type: "directory" }], truncated: false },
  "workspace.search": { matches: [{ path: "README.md", name: "README.md", type: "file" }, { path: "app/reader.ts", name: "reader.ts", type: "file" }], truncated: false },
  "chats.open": { id: "preview-lifted", title: "Local preview chat", agentType: "codex", llm: "gpt-6.1-sol", sessionId: "preview-lifted" },
};

/**
 * The answers a scenario's bridge calls get: the shared ones, with the scenario's own in front. A scenario that answers
 * a call itself also answers its narrower forms (`plugins.catalog:yours` answers `plugins.catalog:yours:view` too).
 */
export function scenarioAnswers(scenario) {
  const own = Object.keys(scenario.answers ?? {});
  const shared = Object.fromEntries(Object.entries(ANSWERS).filter(([key]) => !own.some((mine) => key.startsWith(`${mine}:`))));
  return { ...shared, ...scenario.answers };
}

/**
 * The kinds of chat to look at. `place` is the remembered new-chat place; `open` opens the listed chat on this Mac
 * or in the cloud; `experience` starts the new chat on a Market experience; `catalog` makes the local model read
 * hang or fail; `lift` makes the move to the cloud fail; `selected` is the chat the window restores on opening; `notice` is a pop-up the app raises once it has loaded.
 * `errors` refuses these calls (`{ method: error }`); `emit` sends bridge events after load (`[{ channel, payload, after }]`);
 * `click` presses controls in order once drawn (a label pattern or `css:<selector>`, from `clickAfter` ms); `session` seeds
 * the window's session storage; `page` serves another window's page (`quick-ask.html`) and `size` is that window's size.
 */
const VERSION_PLUGIN = {
  id: "bundle:code-review", name: "Code review", description: "Review changes and prepare a clear summary.",
  provider: { id: "example", name: "Example team", domain: null, logo: null },
  price: { display: "Free", unit: null, amount: null, kind: "free" }, status: "added", scope: "workspace",
  uses: ["skills"], gives: [{ type: "skill", name: "Review changes", ref: "skill-review" }],
  parts: [{ type: "skill", name: "Review changes", ref: "skill-review", status: "added" }],
  requires: [], off_for: { agents: [] }, unavailable: [], bundle: { active_revision: "version-current", version: "2.0.0" },
};
const VERSION_ANSWERS = {
  "app.takePrefill": { view: { view: "page", id: "plugins", payload: { plugin: VERSION_PLUGIN.id } }, prefill: "", grant: null, files: [] },
  "plugins.detail": VERSION_PLUGIN,
  "plugins.revisions": { active_revision: "version-current", revisions: [
    { id: "version-current", version: "2.0.0", source: "github:example/code-review", created_at: "2026-11-08T12:00:00Z" },
    { id: "version-earlier", version: "1.4.0", source: "github:example/code-review", created_at: "2026-11-06T12:00:00Z" },
  ] },
};

// F30 / F26 / F27: every rule in one list, Skills in Files, Plugins without a Skills tab, and a plugin Story that
// replaces the built-in one (scripted, reading the chat's messages through the bridge).
const RULE = (id, kind, scope, config, extra = {}) => ({ id, kind, scope: { type: scope, id: scope }, name: kind, enabled: true, position: 0, config, source: { store: kind === "hook" ? "hook_rule" : kind === "sky" ? "sky_rule" : kind === "plugin" ? "plugin_switch" : "policy_rule", ref: id }, editable: kind !== "plugin", created_at: "2026-11-08T12:00:00Z", updated_at: "2026-11-08T12:00:00Z", ...extra });
const EVERY_RULE_ANSWERS = {
  "app.takePrefill": { view: { view: "page", id: "settings", payload: { section: "rules" } }, prefill: "", grant: null, files: [] },
  "rules.read": { hook_rules: [{ id: "hkr_1", point: "tool.call", match: { connector_app: "gmail" }, action: "require_approval", webhook_id: null, enabled: true }], enabled: true, can_edit: true, webhooks: [] },
  "rules.all": { rollout: [{ decision: "tool_call", mode: "shadow" }, { decision: "spend", mode: "rules" }, { decision: "plugin", mode: "rules" }], rules: [
    RULE("r_hook", "hook", "workspace", { point: "tool.call", action: "require_approval", match: { connector_app: "gmail" } }),
    RULE("r_tool", "tool_call", "workspace", { action: "deny", matcher: "Bash" }),
    RULE("r_cap", "spend_cap", "session", { hardCapUsdMicros: 5_000_000, warnUsdMicros: 1_000_000 }),
    RULE("r_sky", "sky", "person", { effect: "deny", connector_app: "slack" }),
    RULE("r_plugin", "plugin", "person", { "app:gmail": "deny_writes" }),
  ] },
  "rules.explain": { verdict: "deny", explanation: "deny by the workspace policy rule r_tool", winner: { store: "policy_rule", scope: "workspace", ref: "r_tool" }, overruled: [{ store: "hook_rule", scope: "workspace", ref: "hkr_1" }] },
};
const STORY_VIEW = {
  kind: "view", id: "story", title: "Story, retold", plugin_id: "bundle:storyteller", revision_id: "rev-story", read_only: false, origin: "third_party",
  resources: [], values: {}, content: [], replaces: "task-story", capabilities: ["session.events.read"],
  script: "agentsky.ready.then(() => agentsky.read('session.events.read')).then((events) => { const root = document.getElementById('view'); root.innerHTML = ''; const h = document.createElement('h2'); h.textContent = 'What happened, briefly'; root.append(h); for (const event of events) { const p = document.createElement('p'); p.textContent = (event.type === 'user.message' ? 'You: ' : 'Agent: ') + event.text; root.append(p); } });",
};
const STORY_ANSWERS = {
  "plugins.catalog:yours": { data: [{ id: "bundle:storyteller", name: "Storyteller", status: "added", source: "bundle", contributions: [STORY_VIEW] }], next_cursor: null },
  // The built-in views stay on, so the plugin's Story has a built-in one to stand in for.
  "plugins.catalog:yours:view": { data: PREINSTALLED_VIEWS, next_cursor: null },
  "plugins.viewRead": [{ type: "agent.message", text: "Summarised 42 calls and drafted 9 follow-ups." }, { type: "user.message", text: "Summarise every customer call from last quarter." }],
};

/** The Plugins page with the pre-installed plugins: the right-panel views (one switched off) and the chat apps, with
 *  an uninstalled view offered again in Discover. */
// The first-party provider, named as the brand names it.
const AGENTSKY = { id: "agentsky", name: BRAND.productName, domain: "agentsky.dev", logo: null };
const FREE = { display: "Free", unit: null, amount: null, kind: "free" };
const preinstalledView = (key, name, description, state = "enabled") => ({
  id: `view:${key}`, name, description, provider: AGENTSKY, price: FREE, status: state === "enabled" ? "added" : state === "disabled" ? "off" : "available",
  scope: "workspace", uses: [], gives: [], parts: [], requires: [], off_for: { agents: [] }, preinstalled: { kind: "view", state },
});
const preinstalledChat = (platform, name, description, status = "available") => ({
  id: `chat:${platform}`, name, description, provider: { id: platform, name, domain: null, logo: null }, price: FREE, status, scope: "me", uses: ["message"],
  gives: [], parts: [], requires: [], off_for: { agents: [] }, preinstalled: { kind: "channel", state: "enabled" },
});
const preinstalledHarness = (agentType, name, description) => ({
  id: `harness:${agentType}`, name, description, provider: { ...AGENTSKY, logo: "https://agentsky.dev/agentsky-mark.svg" }, price: FREE, status: "added",
  scope: "workspace", uses: [], gives: [], parts: [], requires: [], off_for: { agents: [] }, preinstalled: { kind: "harness", state: "enabled" },
});
const PREINSTALLED_ANSWERS = {
  "app.takePrefill": { view: { view: "page", id: "plugins", payload: {} }, prefill: "", grant: null, files: [] },
  "plugins.catalog:yours": { next_cursor: null, unavailable: [], data: [
    preinstalledView("story", "Story", "What happened in a chat, step by step, in the right panel."),
    preinstalledView("background-tasks", "Background tasks", "The helpers an agent started and where each one stands."),
    preinstalledView("status", "Status board", "The status an agent keeps for a chat's work.", "disabled"),
    preinstalledView("code", "Code", "The code, its changes, the repository and the pull request's review."),
    preinstalledChat("telegram", "Telegram", "Chat with your agents in Telegram.", "added"),
    preinstalledHarness("hermes", "Hermes", `${BRAND.productName}'s general-purpose assistant. Works with any model. Start here if unsure.`),
    preinstalledHarness("pi", "pi", "Minimal, fast coding agent with live steering. Works with any model."),
    preinstalledHarness("openclaw", "OpenClaw", "Always-on, autonomous agent for long-running goals."),
    preinstalledHarness("opencode", "opencode", "The open-source coding agent with live steering. Works with any model."),
    preinstalledHarness("claude_code", "Claude Code", "Great for coding and file work. Uses Claude models."),
    preinstalledHarness("codex", "Codex", "OpenAI's coding agent. Works with GPT, Claude, DeepSeek, Kimi, GLM and Grok."),
    preinstalledHarness("dsh", "DeepSeek Harness", "DeepSeek's first-party coding agent. Uses DeepSeek models."),
    preinstalledHarness("kimi_code", "Kimi Code", "Moonshot's first-party coding agent. Works with any model."),
  ] },
  "plugins.catalog:discover": { next_cursor: null, unavailable: [], data: [
    preinstalledView("files", "Files", "The chat's folder and the files shared with it.", "uninstalled"),
    preinstalledChat("discord", "Discord", "Talk to your agents in Discord."),
    preinstalledChat("whatsapp", "WhatsApp", "Message your agents on WhatsApp."),
  ] },
};

/** The Plugins page with setups left unfinished across kinds (an app whose sign-in lapsed, a skill pack waiting on an
 *  app, a custom MCP server without its token) beside the built-in browser and plugins that are ready. */
const plugin = (id, name, description, status, extra = {}) => ({
  id, name, description, provider: { id: id.split(":")[1], name, domain: null, logo: null }, price: FREE, status, scope: "workspace", uses: ["work_apps"],
  gives: [], parts: [], requires: [], off_for: { agents: [] }, ...extra,
});
const NEEDS_SETUP_ANSWERS = {
  "app.takePrefill": { view: { view: "page", id: "plugins", payload: {} }, prefill: "", grant: null, files: [] },
  "plugins.catalog:yours": { next_cursor: null, unavailable: [], data: [
    plugin("app:gmail", "Gmail", "ada@journeys.test", "needs_you"),
    plugin("bundle:hubspot", "HubSpot skills", "Skills and commands for HubSpot", "needs_you", { next: { steps: ["Connect hubspot"] } }),
    plugin("mcp:5f2a91c0", "Linear MCP", "mcp.linear.app", "needs_you", { next: { steps: ["Add its token"] } }),
    plugin("plugin:browser-use", "Web browser", "A browser your agents drive, with the logins you gave it.", "added", { provider: AGENTSKY, preinstalled: { kind: "capability", state: "enabled" } }),
    plugin("app:notion", "Notion", "Your Notion", "added"),
    plugin("app:github", "GitHub", "Your GitHub", "added"),
  ] },
  "plugins.catalog:discover": { next_cursor: null, unavailable: [], data: [
    plugin("app:slack", "Slack", "Bring your agent into Slack.", "available"),
    plugin("app:google_calendar", "Google Calendar", "Read and plan your calendar.", "available"),
  ] },
};

/** Action items as `GET /v1/asks` answers them: the same reading the server uses, in English. */
const asListed = (items) => items.flatMap((item) => askOf(item, { chat: (title) => readableChatTitle(title), need: (line) => readableNeed(line)?.text ?? null }) ?? []);

export const SCENARIOS = {
  "plugins-needs-setup": { place: "cloud", title: "Plugins with unfinished setups gathered in Needs you, and the built-in Web browser", answers: NEEDS_SETUP_ANSWERS },
  "plugins-preinstalled": { place: "cloud", title: "Plugins with the pre-installed views, chat apps and harnesses", answers: PREINSTALLED_ANSWERS },
  "every-rule": { place: "cloud", title: "Settings › Rules with every rule of every kind (F30)", answers: EVERY_RULE_ANSWERS },
  "files-skills": { place: "cloud", title: "The old Files › Skills link, which opens Plugins › Skills with the skills the workspace saved", answers: {
    "app.takePrefill": { view: { view: "page", id: "library", payload: { section: "skills" } }, prefill: "", grant: null, files: [] },
    "library.skills": [
      { id: "skill_review", displayName: "code-review", description: "Review a pull request for correctness and style.", latestRevisionId: "skr_1", status: "active", updatedAt: "2026-11-08T12:00:00Z" },
      { id: "skill_notes", displayName: "meeting-notes", description: "Turn a call transcript into notes and follow-ups.", latestRevisionId: "skr_2", status: "active", updatedAt: "2026-11-07T12:00:00Z" },
    ],
  } },
  "skills-audience": { place: "cloud", title: "Plugins › Skills as an admin: a skill everyone has, your own, a member's, and one nobody starts with", answers: {
    "app.takePrefill": { view: { view: "page", id: "plugins", payload: { tab: "skills" } }, prefill: "", grant: null, files: [] },
    "library.skills": [
      { id: "skill_review", displayName: "code-review", description: "Review a pull request for correctness and style.", latestRevisionId: "skr_1", status: "active", audience: "everyone", updatedAt: "2026-11-08T12:00:00Z" },
      { id: "skill_notes", displayName: "meeting-notes", description: "Turn a call transcript into notes and follow-ups.", latestRevisionId: "skr_2", status: "active", audience: "you", canAddForEveryone: true, updatedAt: "2026-11-07T12:00:00Z" },
      { id: "skill_quotes", displayName: "supplier-quotes", description: "Compare supplier quotes line by line.", latestRevisionId: "skr_3", status: "active", audience: "member", canAddForEveryone: true, updatedAt: "2026-11-06T12:00:00Z" },
      { id: "skill_old", displayName: "release-notes", description: "", latestRevisionId: "skr_4", status: "active", audience: "nobody", canAddForEveryone: true, updatedAt: "2026-11-05T12:00:00Z" },
    ],
  } },
  "meetings-record": { place: "cloud", title: "Files › Meetings with call notes on and no call: Record meeting starts a recording by hand", answers: {
    "app.takePrefill": { view: { view: "page", id: "library", payload: { section: "meetings" } }, prefill: "", grant: null, files: [] },
    "meetingNotes.status": { enabled: true, signedIn: true, running: true, recording: true, canRecord: true, calls: [], finishing: [], problem: null },
  } },
  "meetings-recording-by-hand": { place: "cloud", title: "A meeting recorded by hand: the bar and Files › Meetings offer Stop and save", answers: {
    "app.takePrefill": { view: { view: "page", id: "library", payload: { section: "meetings" } }, prefill: "", grant: null, files: [] },
    "meetingNotes.status": { enabled: true, signedIn: true, running: true, recording: true, canRecord: false,
      calls: [{ id: "Meeting@2026-11-13T09:00:00.000Z", app: "Meeting", startedAt: new Date(Date.now() - 12 * 60_000).toISOString(), note: null, recording: true, skipped: false, manual: true }], finishing: [], problem: null },
  } },
  "plugins-no-skills-tab": { place: "cloud", title: "Plugins with nothing added and nothing to discover: its empty line", answers: { "app.takePrefill": { view: { view: "page", id: "plugins" }, prefill: "", grant: null, files: [] } } },
  "story-replaced": { place: "cloud", open: "cloud", emit: openPanelOn("task-story"), title: "A plugin Story standing in for the built-in Story (F27/F65)", answers: { ...STORY_ANSWERS, "workspace.overview": overviewFixture() } },
  "plugin-versions": { place: "cloud", title: "Plugin saved versions", answers: VERSION_ANSWERS },
  "plugin-versions-error": { place: "cloud", title: "Plugin versions cannot load", pluginVersions: "error", answers: VERSION_ANSWERS },
  "plugin-versions-conflict": { place: "cloud", title: "Plugin restore detects a newer version", pluginRestore: "conflict", click: ["Restore"], clickAfter: 2500, answers: VERSION_ANSWERS },
  "onboarding-no-subscription": { place: "cloud", onboarding: true, title: "First run without local engines or model subscriptions", answers: {
    "local.detect": { claude_code: { installed: false }, codex: { installed: false } },
    "local.list": [], "bots.local": [], "plans.available": [], "plans.connected": [],
    "catalog.agents": [ { kind: "engine", engine_type: "claude_code", name: "Claude Code" }, { kind: "engine", engine_type: "codex", name: "Codex" } ],
    "bots.create": { id: "preview-created-codex" },
  } },
  "fresh-local": { place: "local:claude_code", title: "A new chat on this Mac (Claude Code)" },
  "fresh-cloud": { place: "cloud", title: "A new cloud chat" },
  "tab-switch": { place: "cloud", title: "A cloud account whose Sky is known, for timing each place with &latency=", answers: {
    "sky.thread": "sky-thread", "sky.open": "sky-thread",
  } },
  "fresh-cloud-ask": { place: "cloud", title: "A new cloud chat on an agent that can ask before each tool call, with the rollout on", answers: {
    "composer.options": CLOUD_AGENTS.map((agent) => ({ ...agent, ask: true })),
  } },
  "open-local": { place: "local:claude_code", open: "local", title: "An open chat on this Mac" },
  "open-cloud": { place: "cloud", open: "cloud", title: "An open cloud chat", answers: { "chats.open": CLOUD_CHAT } },
  "relaunch-cloud": { place: "cloud", title: "The open cloud chat again after a relaunch: the chat list, agents and its messages are read alongside the account", answers: { "chats.open": CLOUD_CHAT },
    selected: CLOUD_CHAT.id, storage: { "agentsky:boot-hint": JSON.stringify({ cloud: true, signedIn: true, workspace: "", selected: { chatId: CLOUD_CHAT.id, sessionId: CLOUD_CHAT.sessionId } }) } },
  "open-cloud-ask": { place: "cloud", open: "cloud", title: "An open cloud chat whose owner set it to Ask before each tool call", answers: {
    "sessions.history": askModeTurn(),
    "composer.permissionMode": { mode: "ask", agent_policy: "always_allow", effective: "always_ask", available: true, settable: true },
    "composer.setPermissionMode": { mode: "allow", agent_policy: "always_allow", effective: "always_allow", available: true, settable: true },
  } },
  "open-cloud-ask-viewer": { place: "cloud", open: "cloud", title: "An open cloud chat set to Ask, seen by someone who is not its owner", answers: {
    "sessions.history": askModeTurn(),
    "composer.permissionMode": { mode: "ask", agent_policy: "always_allow", effective: "always_ask", available: true, settable: false },
  } },
  "experience": { place: "cloud", experience: EXPERIENCE, title: "A new chat on a Market experience" },
  "many-models": { place: "local:claude_code", click: ["css:[data-choice=Model] select"], clickAfter: 2200, title: "A new chat on this Mac whose model catalog is long: the menu lists the recommended models and More models…", answers: {
    "local.models": [...LOCAL_MODELS, ...Array.from({ length: 40 }, (_, i) => ({ id: `extra-${i}`, name: `${i % 2 ? "DeepSeek" : "Qwen"} model ${i}`, efforts: [], defaultEffort: null, group: i % 2 ? "DeepSeek" : "Qwen" }))],
  } },
  "catalog-loading": { place: "local:claude_code", catalog: "loading", title: "A new chat on this Mac while its models load" },
  "catalog-error": { place: "local:claude_code", catalog: "error", title: "A new chat on this Mac whose model catalog failed" },
  "rail-team-people": { place: "cloud", title: "A team workspace whose teammates' chats are listed by the person picked in the chat list's filter menu (nobody's until one is picked)", answers: {
    "threads.team": { team: [
      { id: "team-alice-1", sessionId: "team-alice-1", title: "Draft the launch email", agentName: "Claude Code", agentType: "claude_code", updatedAt: "2026-11-14T12:00:00.000Z", owner: { id: "user-alice", name: "Alice Chen", avatarUrl: null } },
      { id: "team-bob-1", sessionId: "team-bob-1", title: "Reconcile October invoices", agentName: "Codex", agentType: "codex", updatedAt: "2026-11-14T11:00:00.000Z", owner: { id: "user-bob", name: "Bob Li", avatarUrl: null } },
      { id: "team-alice-2", sessionId: "team-alice-2", title: "Research competitor pricing", agentName: "Claude Code", agentType: "claude_code", updatedAt: "2026-11-14T10:00:00.000Z", owner: { id: "user-alice", name: "Alice Chen", avatarUrl: null } },
    ], nextCursor: null },
  } },
  "rail-attention": { place: "cloud", selected: "sky-thread", title: "The rail with a chat waiting on a browser hand-off, repeated prompts, Sky's follow-ups and no credit", answers: {
    "chats.list": RAIL_CHATS, "threads.list": { threads: RAIL_CHATS, nextCursor: null }, "threads.team": { team: [], nextCursor: null },
    "sky.followUps": { follow_ups: SKY_FOLLOW_UPS, thread_id: "sky-thread" }, "sky.open": "sky-thread",
    "transcript.credits": { balanceUsd: 0 }, "billing.account": { ...account, balanceUsd: 0 }, "local.list": [],
  }, notice: handoffNotice() },
  "rail-crowded": { place: "cloud", title: "The rail the owner called too messy: days-old failures and questions, and chats on this Mac whose unfinished move to the cloud left a copy", answers: {
    "chats.list": CROWDED_CHATS, "threads.list": { threads: CROWDED_CHATS, nextCursor: null }, "threads.team": { team: [], nextCursor: null },
    "local.list": CROWDED_LOCALS,
  } },
  "agent-picker-plans": { place: "local:codex", click: ["css:[data-choice=Agent] select, [data-choice=Agent] button"], clickAfter: 2500, title: "A new chat whose agent picker lists many cloud agents on connected ChatGPT and Claude plans", answers: {
    "composer.options": MANY_CLOUD_AGENTS, "composer.plans": [{ provider: "openai", name: "ChatGPT" }, { provider: "anthropic", name: "Claude" }],
    "local.detect": { claude_code: { installed: true, signedIn: false, billing: "subscription", subscriptionRoutes: {} }, codex: { installed: true, signedIn: true, billing: "subscription", subscriptionRoutes: {} } },
  } },
  "subscription-limit": { place: "cloud", open: "cloud", title: "An open cloud chat whose Codex subscription hit its limit after switching accounts once: the recovery notice names both accounts (the switch line under the composer waits until the recovery is done)", answers: {
    "sessions.history": historyOf([{ type: "session.status_running", id: "r1" }, { type: "session.error", id: "e1", error: { type: "subscription_exhausted", message: "Codex subscription limit reached." } }, { type: "session.status_idle", id: "i1", stop_reason: { type: "error" } }]),
    "sessions.subscriptionRecovery": { agentType: "codex", status: "idle", modelBilling: "account", lastSubscriptionSwitch: { revision: "switch-1", fromLabel: "Personal", accountLabel: "Work" },
      subscriptionRecovery: { status: "exhausted", accountLabel: "Work", revision: "recovery-1" } },
    "transcript.credits": { balanceUsd: 12 },
    ...chatAnswers({ ...CLOUD_CHAT, agentType: "codex", llm: "gpt-6.1-sol", reasoningEffort: "high" }),
  } },
  "lift-fail": { place: "local:claude_code", open: "local", lift: "fail", click: ["css:[data-session-agent]", "Same agent"], clickAfter: 2200, title: "An open chat on this Mac whose move to the cloud fails" },
  "local-choice": { place: "local:claude_code", open: "local", title: "An open chat on this Mac whose reply asks the person to choose: one button per numbered option", answers: {
    "local.open": { events: LOCAL_CHOICE_TURN, earlier: null, running: false },
  } },
  "local-result": { place: "local:claude_code", open: "local", click: ["css:button.artifact-card[data-artifact]"], clickAfter: 2500, title: "An open chat on this Mac whose turn rendered a video, saved to its synced copy as a result", answers: {
    "local.open": { events: LOCAL_RESULT_TURN, earlier: null, running: false },
    "artifacts.open": { kind: "video", title: "elon_musk_timeline.mp4", mediaType: "video/mp4", sizeBytes: 3351118, artifactId: "file-preview-timeline", version: 1, currentVersion: 1, history: [], owned: true, exportFormats: [], url: "agentsky-artifact://preview-video/index.html" },
    "artifacts.list": [{ columnId: "preview-column", sessionId: "preview-synced", artifactId: "file-preview-timeline", name: "elon_musk_timeline.mp4", version: 1, format: "file", mediaType: "video/mp4", sizeBytes: 3351118, createdAt: "2026-11-10T04:03:45.000Z", publishedAt: "2026-11-10T04:03:45.000Z", shared: false }],
  } },
  "upload-in-flight": { place: "cloud", open: "cloud", upload: "hang", attach: [{ name: "Q3 call notes.pdf", type: "application/pdf", text: "%PDF-1.4 preview" }], title: "An open cloud chat whose picked file is still uploading: its tile shows progress and keeps Remove" },
  "send-fails-once": { place: "cloud", open: "cloud", send: "fail-once", click: ["type:Draft a follow-up for every account that did not reply", "css:.composer [aria-label='Send']"], clickAfter: 2200, title: "An open cloud chat whose first send fails and whose retry lands" },
  "files-asks": { place: "cloud", title: "Files › to-dos: everything waiting on the person as compact Ask cards", answers: {
    "app.takePrefill": pageAt("library", { section: "todos" }),
    "library.asks": { next_cursor: null, data: asListed([
      { id: "ai_spend", kind: "spend", state: "needs_you", title: "Approve sending 233 samples to OpenAI?", detail: "Deal desk", source: { type: "session", id: "sess_deal", url: null }, created_at: "2026-11-09T09:00:00.000Z", updated_at: "2026-11-09T09:00:00.000Z",
        primary_action: { type: "answer", label: "Review", requires_person: true, input: { options: [{ id: "confirm", label: "Approve" }, { id: "decline", label: "Not now" }], allow_free_text: false } } },
      { id: "ai_question", kind: "question", state: "needs_you", title: "Which of the two pricing drafts should go to Divij? The second keeps the annual discount.", detail: "Pricing for Divij", source: { type: "session", id: "sess_price", url: null }, created_at: "2026-11-09T08:00:00.000Z", updated_at: "2026-11-09T08:00:00.000Z",
        primary_action: { type: "answer", label: "Answer", requires_person: false, input: { options: [], allow_free_text: true } } },
      { id: "ai_failed", kind: "failure", state: "needs_you", title: "RFC-0178 computer-use test", detail: "The run stopped after 3 retries.", source: { type: "session", id: "sess_cu", url: null }, created_at: "2026-11-09T07:00:00.000Z", updated_at: "2026-11-09T07:00:00.000Z",
        primary_action: { type: "see", label: "Open", requires_person: false } },
      { id: "ai_sign", kind: "signature", state: "needs_you", title: "Sign the DeepMind NDA", detail: "Version 2", source: { type: "document", id: "sig_1", url: "https://agentsky.dev/sign/sig_1" }, created_at: "2026-11-09T06:00:00.000Z", updated_at: "2026-11-09T06:00:00.000Z",
        primary_action: { type: "open", label: "Review and sign", requires_person: true, url: "https://agentsky.dev/sign/sig_1" } },
      { id: "ai_proposal", kind: "document_proposal", state: "proposed", title: "Tighten the intro of the launch plan", detail: "Launch plan.md", source: { type: "document", id: "doc_launch", url: null }, created_at: "2026-11-09T05:00:00.000Z", updated_at: "2026-11-09T05:00:00.000Z",
        primary_action: { type: "start", label: "Start", requires_person: false } },
    ]) },
    "library.todos": { todos: [], sources: [], next_cursor: null },
  } },
  "session-overview": { place: "cloud", open: "cloud", emit: openPanelOn("status-update"), title: "An open cloud chat whose panel holds the Session overview (its Summary tab), with every section of the shared fixture", answers: {
    "workspace.overview": overviewFixture(),
    "workspace.exec": { exit_code: 0, stdout: "README.md\napp\npackage.json\nsrc\n", stderr: "", truncated: false, timed_out: false },
    "plugins.catalog:yours": { ...PREINSTALLED_ANSWERS["plugins.catalog:yours"], data: PREINSTALLED_ANSWERS["plugins.catalog:yours"].data.map((plugin) => ({ ...plugin, status: "added" })) },
    "workspace.story": { offered: true, story: { task_id: "task-login", sessions: [], people: [{ user_id: "ada", name: "Ada" }], next_cursor: null, entries: [
      { id: "s1", at: "2026-11-09T09:40:00.000Z", kind: "message", actor: { kind: "person", user_id: "ada", name: "Ada" }, text: "Move the login page to the new design." },
      { id: "s2", at: "2026-11-09T09:52:00.000Z", kind: "file.changed", actor: { kind: "agent", agent_type: "claude_code" }, text: "login.tsx" },
      { id: "s3", at: "2026-11-09T09:56:00.000Z", kind: "message", actor: { kind: "agent", agent_type: "codex" }, text: "Reviewed the diff." },
    ] } },
    "sessions.history": historyOf([
      tool("w1", "Write", { file_path: "/data/workspace/app/src/login.tsx", content: "export function Login() { return null; }\n" }, { text: "Wrote login.tsx" }),
      tool("g1", "Bash", { command: "gh pr create --fill" }, { stdout: "https://github.com/acme/web/pull/412\n" }),
    ]),
    "workspace.changes": { repos: [], limit: 20 },
  } },
  "share-logins-default": { place: "cloud", open: "cloud", click: ["css:[data-thread-share]"], clickAfter: 2200, title: "Share dialog in a team workspace: the owner's logins are shared with teammates by default, with the switch to turn it off", answers: {
    "share.access": { access: "owner", visibility: "workspace", title: "Summarise every customer call", owner: { name: "Ada Lovelace", email: "ada@acme.dev" }, viewers: [], workspace: { name: "Acme", personal: false }, logins_shared: { enabled: true, default: true, sites: null, since: "2026-11-12T09:00:00.000Z", suspended: null } },
    "share.link": "unavailable",
    "browserLogins.list": [{ scope: "mine", sites: [{ site: "github.com", status: "ready" }, { site: "notion.so", status: "ready" }] }],
  } },
  "browser-empty": { place: "cloud", open: "cloud", emit: openPanelOn("browser"), title: "An open cloud chat's empty browser: the one toolbar row, signed-in, this session's and recent sites, no test domain", answers: {
    "workspace.overview": overviewFixture(),
    "browserLogins.list": [{ scope: "mine", sites: [{ site: "github.com", status: "ready" }, { site: "notion.so", status: "ready" }, { site: "figma.com", status: "needs_signin" }] }],
    "sessions.history": historyOf([tool("b1", "browser_navigate", { url: "https://docs.acme.dev/start" }, { text: "Opened the docs" }), tool("b2", "browser_navigate", { url: "https://httpbin.org/anything" }, { text: "Checked the request" })]),
  }, storage: { "panel-new-tab-recent": JSON.stringify(["https://httpbin.org/get", "https://example.com/", "https://linear.app/", "https://vercel.com/", "https://stripe.com/", "https://slack.com/"].map((url, index) => ({ url, title: new URL(url).host, openedAt: Date.parse("2026-11-09T09:00:00.000Z") - index * 60_000 }))) } },
  "panel-new-tab": { place: "cloud", open: "cloud", emit: PANEL_OPEN, title: "An open cloud chat whose panel opens on one New tab beside the pinned Summary: the browser start page with the caret in its address field, signed-in, this session's and recent sites, then the views this chat can open", answers: {
    "workspace.overview": overviewFixture(),
    "browserLogins.list": [{ scope: "mine", sites: [{ site: "github.com", status: "ready" }, { site: "notion.so", status: "ready" }] }],
    "sessions.history": historyOf([tool("b1", "browser_navigate", { url: "https://docs.acme.dev/start" }, { text: "Opened the docs" })]),
  }, storage: { "panel-new-tab-recent": JSON.stringify(["https://linear.app/", "https://vercel.com/", "https://stripe.com/"].map((url, index) => ({ url, title: new URL(url).host, openedAt: Date.parse("2026-11-09T09:00:00.000Z") - index * 60_000 }))) } },
  "browser-new": { place: "cloud", open: "cloud", emit: openPanelOn("browser"), title: "An open cloud chat's browser with no history at all: the one toolbar row and a one-line hint", answers: { "workspace.overview": overviewFixture() } },
  "browser-agent": { place: "cloud", open: "cloud", emit: PANEL_OPEN, title: "An open cloud chat's browser while the agent drives it on this Mac: Take over in the one toolbar row, its tabs as one menu", answers: {
    "workspace.overview": overviewFixture(),
    "sessions.history": { ...historyOf([tool("b0", "browser_navigate", { url: "https://linear.app/acme/login" }, { text: "Opened Linear" }), { type: "session.status_running", id: "run-browse" }]), session: { id: "chat-long", title: LONG_TITLE, status: "running" } },
    "agentBrowser.list": [{ id: "ab1", chatId: "chat-long", state: "live", action: { kind: "click", name: "Sign in" }, tabs: [{ id: 1, title: "Linear", url: "https://linear.app/acme/login", active: true }, { id: 2, title: "Acme docs", url: "https://docs.acme.dev/start", active: false }] }],
  } },
  "code-area": { place: "cloud", open: "cloud", emit: openPanelOn("code", { view: "diffstat" }), title: "An open cloud chat whose Code area holds Code, Changes, Repository and Code Review", answers: {
    "sessions.history": historyOf([
      tool("w1", "Write", { file_path: "/data/workspace/app/src/pricing.ts", content: "export const PLANS = [\"free\", \"team\"];\n" }, { text: "Wrote pricing.ts" }),
      tool("e1", "Edit", { file_path: "/data/workspace/app/README.md", old_string: "Plans", new_string: "Plans and prices" }, { text: "Edited README.md" }),
      tool("g1", "Bash", { command: "git status --short" }, { stdout: " M README.md\n?? src/pricing.ts\n" }),
      tool("g2", "Bash", { command: "gh pr create --fill" }, { stdout: "https://github.com/acme/web/pull/42\n" }),
    ]),
    "workspace.changes": { repos: [], limit: 20 },
  } },
  "background-tasks": { place: "cloud", open: "cloud", emit: openPanelOn("subagents"), title: "An open cloud chat whose Background tasks list a delegate call and one native child once", answers: {
    "sessions.history": historyOf([
      tool("t1", "Task", { description: "Audit links", prompt: "Check every link on the pricing page" }, { text: "All 12 links work." }),
      tool("s1", "spawn_agent", { task: "Write tests" }, { type: "collabAgentToolCall", prompt: "Write tests for pricing.ts", receiverThreadIds: ["tests-child"], agentsStates: { "tests-child": { status: "running" } } }),
      tool("s2", "wait", { ids: ["tests-child"] }, { type: "collabAgentToolCall", prompt: "Write tests for pricing.ts", receiverThreadIds: ["tests-child"], agentsStates: { "tests-child": { status: "completed", message: "Added 6 tests; all pass." } } }),
    ]),
  } },
  "browser-handoff": { place: "cloud", open: "cloud", title: "An open cloud chat whose turn handed its browser to the person to sign in (a real App Store Connect turn)", answers: handoffTurn() },
  "two-runs": { place: "cloud", open: "cloud", title: "An open cloud chat where two people's runs work at once, read by the Session owner (Stop, Stop all)", answers: twoRuns("ada") },
  "marketing-agents": { place: "cloud", click: ["css:[data-choice=Agent] select"], clickAfter: 2200, title: "The homepage hero: the Acme workspace starting a new chat, its agent picker listing this Mac's agents on the person's own plans and the cloud's", answers: {
    ...marketingTeam(), "composer.options": MARKETING_AGENTS, "composer.plans": [{ provider: "openai", name: "ChatGPT" }, { provider: "anthropic", name: "Claude" }],
  } },
  "marketing-team": { place: "cloud", selected: "launch-plan", title: "The homepage hero: a team workspace whose open chat two people run at once", answers: marketingTeam() },
  "two-runs-member": { place: "cloud", open: "cloud", title: "The same two runs read by a member who owns neither run: the question waits for Bo, no Stop all", answers: twoRuns("cy") },
  "automations-paused": { place: "cloud", title: "Settings › Automations: one paused by its owner, one paused after failed runs, one active", answers: {
    "routines.list": { items: [
      AUTOMATION("rtn_manual", "Weekly backlog review", "paused", { type: "manual" }),
      AUTOMATION("rtn_failed", "Daily invoice digest", "paused", { type: "error", error: { type: "agent_not_found_error" }, consecutive_failures: 3 }),
      AUTOMATION("rtn_active", "Morning news brief", "active", null),
    ], hasMore: false, cursor: null },
    "routines.agents": [{ id: "agent_preview", name: "Research buddy" }],
    "app.takePrefill": pageAt("settings", { section: "automations" }),
  } },
  "agent-permissions": { place: "cloud", title: "An agent's page › What this agent may do: one setting of its own, a member's looser one waiting, the rest opened", answers: {
    "app.takePrefill": pageAt("market", { agent: "agent_preview" }),
    "agents.list": [{ id: "agent_preview", name: "Research buddy", agentType: "claude_code", llm: "claude-opus-5-5", agentName: "Claude Code", modelName: "Claude Opus 5.5", sessionCount: 2, needsAccount: false }],
    "agents.read": { description: "Reads the week's customer calls and drafts follow-ups.", connectionSupport: { channels: "all", connectors: "all" }, defaultSessionId: null },
    "agents.form": { channels: ["slack", "telegram"], accounts: {} }, "agents.record": [], "channels.list": { chats: [] },
    "agents.permissions": { permissions: [
      { target: "api_key.create", title: "Create an API key", tier: "write", default: "ask", permission: "deny", source: "agent", locked: false },
      { target: "tool.buy_credit", title: "Buy credit", tier: "spend", default: "ask", permission: "ask", source: "default", locked: false, requested: "allow" },
      { target: "universe.member.list", title: "List workspace members", tier: "read", default: "allow", permission: "allow", source: "default", locked: false },
      { target: "rule.create", title: "Add a rule", tier: "write", default: "ask", permission: "ask", source: "workspace", locked: false },
      { target: "tool.delete_account", title: "Request deletion of your account", tier: "admin", default: "deny", permission: "deny", source: "default", locked: true },
      { target: "plugin:acme/search", tier: "read", default: "allow", permission: "allow", source: "default", locked: false },
    ] },
  }, click: ["css:[data-agent-part=permissions] > summary", "css:[data-agent-permissions-all]"], clickAfter: 2500 },
  ...acceptanceScenarios(),
};

/** A page the window opens on, as the shell's prefill answers it. */
function pageAt(id, payload = null) {
  return { view: { view: "page", id, payload }, prefill: "", grant: null, files: [] };
}

/** The shell opening the listed cloud chat with its panel on `tab`, as a notification or the menu does. */
function openPanelOn(tab, payload = null) {
  return [
    { channel: "navigate", payload: { view: "chat", id: CLOUD_CHAT.id, panelTab: { tab, payload } }, after: 1200 },
    { channel: "navigate", payload: { view: "panel", action: "open" }, after: 1900 },
  ];
}

/** A turn on this Mac still running: two calls folded, a command in flight and the agent's words so far. */
function localRunningTurn() {
  const at = (index) => new Date(Date.now() - (40 - index * 6) * 1000).toISOString();
  return [
    { type: "user.message", id: "u-run", content: [{ type: "text", text: "Fix the failing pricing tests and tell me what was wrong." }], at: at(0) },
    { type: "session.status_running", id: "running", at: at(0) },
    { type: "agent.message", id: "agent:plan", text: "I'll run the pricing tests first to see what fails.", at: at(1) },
    { type: "agent.tool_use", id: "tool:read", part: { call_id: "read", tool_name: "Read", args: { file_path: "/Users/qa/Projects/qa-project/src/pricing.ts" }, done: false }, at: at(2) },
    { type: "agent.tool_result", id: "toolr:read", part: { call_id: "read", done: true, result: "export const PLANS = …", status: "ok" }, at: at(3) },
    { type: "agent.tool_use", id: "tool:edit", part: { call_id: "edit", tool_name: "Edit", args: { file_path: "/Users/qa/Projects/qa-project/src/pricing.ts", old_string: "0.2", new_string: "0.25" }, done: false }, at: at(4) },
    { type: "agent.tool_result", id: "toolr:edit", part: { call_id: "edit", done: true, result: "Edited pricing.ts", status: "ok" }, at: at(5) },
    { type: "agent.tool_use", id: "tool:test", part: { call_id: "test", tool_name: "Bash", args: { command: "npm test -- pricing", description: "Run the pricing tests" }, done: false }, at: at(6) },
  ];
}

/** An agent's request for a credential in an open cloud chat: the Ask card's secret fill form. */
function secretAskHistory() {
  return historyOf([[
    { type: "agent.message", id: "a-secret", parts: [{ type: "text", text: "To read the Linear issues I need an API key. I asked for one below; the value goes to your Secrets, never into this chat." }] },
    { type: "agent.tool_use", id: "u-rs1", part: { type: "tool_call", call_id: "rs1", tool_name: "request_secret", args: { requestId: "rs1", name: "LINEAR_API_KEY", host: "api.linear.app", header: "Authorization", valueTemplate: "Bearer {secret}", reason: "Read the open issues in the Web project." } } },
  ]]);
}

/** A pull request as the code review read answers it, for the review panel. */
function reviewSnapshot() {
  return {
    target: { url: "https://github.com/acme/web/pull/42", owner: "acme", repo: "web", number: 42 },
    title: "Pricing page: annual plans and the new tiers", state: "open", draft: false, head: "9f3c2a1d8e7b6a5f4c3d2e1f0a9b8c7d6e5f4a3b", base: "main",
    changedFiles: 2, additions: 14, deletions: 3, body: "Adds the annual toggle and the Team tier.",
    files: { ok: true, value: [
      { filename: "src/pricing.ts", additions: 9, deletions: 2, patch: "@@ -1,6 +1,13 @@\n-export const PLANS = [\"free\", \"pro\"];\n+export const PLANS = [\"free\", \"pro\", \"team\"];\n+\n+export const ANNUAL_DISCOUNT = 0.2;\n export function price(plan) {\n-  return BASE[plan];\n+  const monthly = BASE[plan];\n+  return annual ? monthly * 12 * (1 - ANNUAL_DISCOUNT) : monthly;\n }" },
      { filename: "README.md", additions: 5, deletions: 1, patch: "@@ -3,3 +3,7 @@\n-## Plans\n+## Plans and prices\n+\n+Free, Pro and Team, monthly or yearly." },
    ] },
    checks: { ok: true, value: [{ name: "test", status: "completed", conclusion: "success" }, { name: "lint", status: "completed", conclusion: "success" }] },
    reviews: { ok: true, value: [] }, comments: { ok: true, value: [{ user: { login: "bo-chen" }, body: "Should Team show a seat price?" }] },
  };
}

/** The states the design acceptance walks that no other scenario shows. */
function acceptanceScenarios() {
  const offline = { code: "ENOTFOUND", message: "fetch failed" };
  const question = noticeWords("question", { chat: "Pricing for Divij", need: "Which of the two pricing drafts should go to Divij? The second keeps the annual discount." });
  const questionLook = noticeLook(question.id);
  const approval = noticeLook("approval");
  const localApproval = noticeWords("approval", { chat: LOCAL_CHAT.title, need: "An agent asks to run a command that deletes or overwrites files." });
  return {
    "signed-out": { place: "cloud", title: "Signed out: the sign-in screen", answers: {
      "auth.state": { signedIn: false, status: "signed-out", generation: 1 }, "local.list": [], "chats.list": [],
    } },
    "first-chat-empty": { place: "cloud", title: "Signed in with no chats yet: the empty rail and a new chat", answers: {
      "chats.list": [], "threads.list": { threads: [], nextCursor: null }, "threads.team": { team: [], nextCursor: null }, "local.list": [],
    } },
    "local-running": { place: "local:claude_code", open: "local", title: "A turn on this Mac mid-stream: work rows folding, the spinner and Stop in the action slot", answers: {
      "local.open": { events: localRunningTurn(), earlier: null, running: true },
    } },
    "local-approval": { place: "local:claude_code", open: "local", title: "A turn on this Mac waiting for the person to allow a command that deletes files: the chat waits under Needs you, the transcript shows the Ask card in its confirm form with Deny and Allow, and the pop-up only opens the chat", answers: {
      "local.open": { events: localRunningTurn(), earlier: null, running: true },
      "remoteControl.state": { enabled: false, controllers: [], prompts: [{ id: "prm_preview", chatId: LOCAL_CHAT.chatId, command: "rm -rf dist && npm test -- pricing", remote: false, reaches: null, undoable: false, mode: "manual", openedAt: new Date().toISOString() }] }, "remoteControl.answerHere": { accepted: true }, "local.permissionMode": { mode: "manual" },
    }, notice: { key: `local:${LOCAL_CHAT.chatId}`, kind: approval.kind, tone: approval.tone, action: localApproval.action, holdMs: approval.holdMs, title: localApproval.title, body: localApproval.line, view: { view: "local", id: LOCAL_CHAT.chatId }, covers: null } },
    "local-approval-control": { place: "local:claude_code", open: "local", title: "A turn on this Mac waiting for the person to allow a command that controls other apps: the Ask card names what it can reach and that Allow asks for Touch ID", answers: {
      "local.open": { events: localRunningTurn(), earlier: null, running: true },
      "remoteControl.state": { enabled: false, controllers: [], prompts: [{ id: "prm_preview_control", chatId: LOCAL_CHAT.chatId, command: "osascript -e 'tell application \"Safari\" to activate'", remote: true, reaches: ["control other apps on your Mac"], undoable: true, mode: "auto", openedAt: new Date().toISOString() }] }, "remoteControl.answerHere": { accepted: true }, "local.permissionMode": { mode: "auto" },
    } },
    "ask-fill-secret": { place: "cloud", open: "cloud", title: "An open cloud chat whose agent asks for a credential: the Ask card's secret form", answers: {
      "sessions.history": secretAskHistory(), "transcript.vault": { available: true, names: [] },
    } },
    "share-file": { place: "cloud", title: "Files › a file's Share dialog: workspace access, people and the public link", answers: {
      "app.takePrefill": pageAt("library", { section: "all" }),
      "library.links": { link: { id: "lnk-brief", workspace: "Acme", workspaceAccess: "view", members: [{ userId: "u-bo", access: "edit" }], guests: [{ email: "partner@outside.test", access: "view" }], publicEnabled: false, editable: true, sharedUrl: "https://agentsky.dev/s/lnk-brief", publicUrl: null },
        availableMembers: [{ userId: "u-bo", name: "Bo Chen", email: "bo@journeys.test" }, { userId: "u-cy", name: "Cy Park", email: "cy@journeys.test" }] },
      "library.menu": "share",
    }, click: ["More actions for Customer brief"], clickAfter: 1500 },
    "share-personal": { place: "cloud", open: "cloud", title: "Share dialog in a personal workspace: no logins switch", answers: {
      "share.access": { access: "owner", visibility: "private", title: "Summarise every customer call", owner: { name: "Ada Lovelace", email: "ada@acme.dev" }, viewers: [], workspace: { name: "Personal", personal: true }, logins_shared: null },
      "share.link": "unavailable",
    }, click: ["css:[data-thread-share]"], clickAfter: 2200 },
    "chats-page": { place: "cloud", title: "The Chats page: every chat in status order", answers: {
      "app.takePrefill": pageAt("chats"), "chats.list": RAIL_CHATS, "threads.list": { threads: RAIL_CHATS, nextCursor: null }, "threads.team": { team: [], nextCursor: null }, "local.list": [],
    } },
    "palette": { place: "cloud", title: "The search palette (⌘K) over the rail's chats", answers: {
      "chats.list": RAIL_CHATS, "threads.list": { threads: RAIL_CHATS, nextCursor: null }, "threads.team": { team: [], nextCursor: null }, "local.list": [LOCAL_CHAT],
    }, emit: [{ channel: "navigate", payload: { view: "search" }, after: 1500 }] },
    "notice-popup": { place: "cloud", title: "The floating Needs-you pop-up for a chat that asked a question", answers: {
      "chats.list": RAIL_CHATS, "threads.list": { threads: RAIL_CHATS, nextCursor: null }, "threads.team": { team: [], nextCursor: null },
    }, notice: { key: "rail-debug", kind: questionLook.kind, tone: questionLook.tone, action: question.action, holdMs: questionLook.holdMs, title: question.title, body: question.line, view: { view: "chat", id: "rail-debug" }, covers: null } },
    "files-list": { place: "cloud", title: "Files with saved documents and uploads", answers: { "app.takePrefill": pageAt("library", { section: "all" }) } },
    "design-systems": { place: "cloud", title: "Files › Design systems: one shared by public link with one file, one kept in the workspace with several", answers: {
      "app.takePrefill": pageAt("library", { section: "design-systems" }),
      "library.designSystems": { artifacts: [
        { id: "ds-brand", name: "Acme brand", shareUrl: "https://agentsky.dev/s/ds-brand", updatedAt: "2026-11-10T09:00:00.000Z", version: 3, fileCount: 4 },
        { id: "ds-tokens", name: "Product tokens", shareUrl: null, updatedAt: "2026-11-02T09:00:00.000Z", version: 1, fileCount: 1 },
      ] },
    } },
    "files-empty": { place: "cloud", title: "Files with nothing in it yet", answers: {
      "app.takePrefill": pageAt("library", { section: "all" }), "library.artifacts": { artifacts: [], total: 0, nextCursor: null }, "library.files": { data: [] },
    } },
    "document-reader": { place: "cloud", title: "A document from Files open in the reader: header, Ask agent, its actions and an agent's proposal in the notice slot", answers: {
      "app.takePrefill": pageAt("library", { section: "all" }),
      "artifacts.open": { kind: "markdown", title: "Launch plan.md", artifactId: "art-launch", version: 3, currentVersion: 3, owned: true, history: [], exportFormats: ["pdf", "docx"], mediaType: "text/markdown", text: LAUNCH_PLAN },
      "artifacts.source": { revision: "3", mediaType: "text/markdown", format: "file", text: LAUNCH_PLAN, editable: true },
      "library.asks": { next_cursor: null, data: asListed([{ id: "ai_launch", kind: "document_proposal", state: "proposed", title: "Tighten the intro of the launch plan", detail: "Launch plan.md", source: { type: "document", id: "art-launch", url: null },
        created_at: "2026-11-12T08:00:00.000Z", updated_at: "2026-11-12T08:00:00.000Z", primary_action: { type: "start", label: "Start", requires_person: false } }]) },
    }, click: ["Open Launch plan\\.md"], clickAfter: 1500 },
    "settings-home": { place: "cloud", title: "Settings on its first section: You, This Mac, Language and Billing in the list", answers: { "app.takePrefill": pageAt("settings") } },
    "settings-subscriptions": { place: "cloud", title: "Settings › Subscriptions with a connected account and one whose sign-in lapsed", answers: { "app.takePrefill": pageAt("settings", { section: "plans" }) } },
    "settings-members": { place: "cloud", title: "Settings › Members with three members and a pending invite", answers: { "app.takePrefill": pageAt("settings", { section: "members" }) } },
    "settings-automations": { place: "cloud", title: "Settings › Automations with an active and a paused automation", answers: { "app.takePrefill": pageAt("settings", { section: "automations" }) } },
    "review-comment": { place: "cloud", title: "An open cloud chat's Code Review: a pull request's diff and Post review on the one composer with its review verbs", answers: {
      "sessions.history": historyOf([tool("g2", "Bash", { command: "gh pr create --fill" }, { stdout: "https://github.com/acme/web/pull/42\n" })]),
      "transcript.codeReview": { url: reviewSnapshot().target.url, snapshot: reviewSnapshot() }, "workspace.changes": { repos: [], limit: 20 },
      "chats.open": CLOUD_CHAT, "workspace.overview": overviewFixture(),
      "plugins.catalog:yours": { ...PREINSTALLED_ANSWERS["plugins.catalog:yours"], data: PREINSTALLED_ANSWERS["plugins.catalog:yours"].data.map((plugin) => ({ ...plugin, status: "added" })) },
    }, emit: openPanelOn("code", { view: "pr", prUrl: "https://github.com/acme/web/pull/42" }), click: ["^\\s*Post review"], clickAfter: 3200 },
    "offline": { place: "cloud", title: "No connection: the rail, the agents and the chat list cannot be reached", errors: Object.fromEntries(["chats.list", "threads.list", "threads.team", "composer.options", "composer.plans", "sky.followUps", "agents.composer", "settings.read", "billing.account", "transcript.credits"].map((method) => [method, offline])) },
    "update-ready": { place: "cloud", title: "A downloaded update waiting in the rail", answers: { "app.updateState": { ready: "0.4.240", restarting: false, failure: null } } },
    "side-chat": { place: "cloud", title: "An open cloud chat with Side chat open in the panel, one question already answered", answers: {
      "chats.open": CLOUD_CHAT, "workspace.overview": overviewFixture(),
      "sessions.history": { session: { id: "chat-long", title: LONG_TITLE, status: "idle" }, earlier: null, events: [
        { type: "user.message", id: "m1", parts: [{ type: "text", text: "Summarise every customer call from last quarter." }] },
        { type: "agent.message", id: "m2", messageId: "m2", parts: [{ type: "text", text: "I read 42 call notes and drafted 9 follow-ups. Most customers asked about annual billing and the Team tier." }] },
      ].map((event, index) => ({ ...event, processed_at: new Date(Date.parse("2026-11-08T12:00:00.000Z") + index * 1000).toISOString() })) },
    }, session: {
      "side-chat:chat-long": JSON.stringify([
        { role: "user", content: "Which calls were the longest?" },
        { role: "assistant", content: "The three longest were **Acme** (52 min), **Globex** (47 min) and **Initech** (41 min). All three asked about annual billing.", looked: ["Read the call notes"] },
      ]),
    }, emit: openPanelOn("side-chat") },
    "quick-ask": { place: "cloud", page: "quick-ask.html", size: { width: 680, height: 124 }, title: "The Quick Ask window (680×124, as the shell opens it)" },
  };
}

/**
 * The Session overview the web's tests draw (`session-overview-fixture.json` beside the shared model), with its
 * running runs started a few minutes ago so their elapsed time reads as it would live; null with no web packages
 * beside this checkout.
 */
export function overviewFixture(now = Date.now()) {
  const file = fileURLToPath(new URL("../../../ts/packages/uikit-components/src/session-overview-fixture.json", import.meta.url));
  if (!existsSync(file)) return null;
  const overview = JSON.parse(readFileSync(file, "utf8"));
  return { ...overview, sections: overview.sections.map((section) => (section.id !== "runs" ? section : {
    ...section, rows: section.rows.map((row, index) => (row.state === "running" ? { ...row, started_at: new Date(now - (130 + index * 85) * 1000).toISOString() } : row)),
  })) };
}

/** Two people's runs in one Session (F08/F20/F29), as the history, the run list and the reader answer them. */
function twoRuns(reader) {
  const started = Date.now() - 3 * 60_000;
  const at = (index) => new Date(started + index * 1000).toISOString();
  const events = [
    { type: "user.message", id: "u-ada", run_id: "run_ada", actor: { id: "ada", name: "Ada" }, parts: [{ type: "text", text: "Fix the failing pricing tests." }] },
    { type: "user.message", id: "u-bo", run_id: "run_bo", actor: { id: "bo", name: "Bo" }, parts: [{ type: "text", text: "Write the release notes for 2.4." }] },
    { type: "agent.tool_use", id: "t-bo", run_id: "run_bo", part: { type: "tool_call", call_id: "call_1", tool_name: "Read", args: { file_path: "/data/workspace/app/CHANGELOG.md" } } },
    { type: "agent.tool_use", id: "t-ada", run_id: "run_ada", part: { type: "tool_call", call_id: "call_1", tool_name: "Bash", args: { command: "npm test -- pricing" } } },
    { type: "agent.tool_result", id: "r-bo", run_id: "run_bo", part: { type: "tool_result", call_id: "call_1", tool_name: "Read", status: "ok", result: { text: "## 2.3" } } },
    { type: "agent.message", id: "m-bo", messageId: "m-bo", run_id: "run_bo", parts: [{ type: "text", text: "Drafted the 2.4 notes; one question before I publish." }, { type: "tool_call", index: 1, call_id: "q-publish", tool_name: "ask_user", args: { requestId: "q-publish", question: "Publish the 2.4 release notes to the docs site?", options: [{ id: "yes", label: "Publish" }, { id: "no", label: "Keep as a draft" }], allowFreeText: false, requiredUserId: "bo" } }] },
  ].map((event, index) => ({ ...event, at: at(index), processed_at: at(index) }));
  return {
    "auth.state": { signedIn: true, email: PERSON, name: LONG_NAME, generation: 1, status: "signed-in", userId: reader },
    "sessions.history": { events, session: { id: "chat-long", title: LONG_TITLE, status: "running" }, earlier: null },
    "sessions.runs": { viewer: { userId: reader, sessionOwnerId: "ada", workspaceRole: "member" }, status: "running",
      activeRuns: [{ run_id: "run_ada", status: "running", initiator_user_id: "ada" }, { run_id: "run_bo", status: "waiting_input", initiator_user_id: "bo" }],
      names: { ada: "Ada", bo: "Bo", cy: "Cy" } },
    "sessions.stopRun": { ok: false, error: "Only the person who started this run, the Session owner or a workspace owner or admin may stop it.", code: "stop_forbidden" },
  };
}

/** The homepage hero's picture: Maya's view of the Acme workspace, her chats with different agents in the rail, a
 *  teammate's in Team, and the open Launch plan chat where Maya's and Alex's runs share one Claude Code session. Clean
 *  sample names, so the screenshot can be published. */
function marketingTeam() {
  const at = (index) => new Date(Date.now() - (12 - index) * 60_000).toISOString();
  const LAUNCH = { id: "launch-plan", columnId: "launch-plan", sessionId: "launch-plan", title: "Launch plan", agentType: "claude_code", llm: "claude-opus-5-5", reasoningEffort: "high" };
  const chats = [
    railChat("launch-plan", "Launch plan", 1, { working: true, attention: "working", agentType: "claude_code", llm: "claude-opus-5-5" }),
    railChat("rivals", "Research how rivals price", 18, { attention: "done", agentType: "codex", llm: "gpt-6.1-sol" }),
    railChat("metrics", "Weekly metrics report", 45, { attention: "done", agentType: "claude_code", llm: "claude-opus-5-5" }),
    railChat("nightly", "Nightly sales report", 6 * 60, { agentType: "claude_code", llm: "claude-opus-5-5" }),
  ];
  const events = [
    { type: "user.message", id: "u-maya", run_id: "run_maya", actor: { id: "maya", name: "Maya" }, parts: [{ type: "text", text: "Build the pricing sheet from Sam's research." }] },
    { type: "agent.tool_use", id: "t-maya", run_id: "run_maya", part: { type: "tool_call", call_id: "call_1", tool_name: "Read", args: { file_path: "/data/workspace/research/rival-pricing.md" } } },
    { type: "agent.tool_result", id: "r-maya", run_id: "run_maya", part: { type: "tool_result", call_id: "call_1", tool_name: "Read", status: "ok", result: { text: "# Rival pricing" } } },
    { type: "agent.message", id: "m-maya", messageId: "m-maya", run_id: "run_maya", parts: [{ type: "text", text: "Done. pricing-sheet.xlsx has three tiers, each next to the four rivals Sam found." }] },
    { type: "user.message", id: "u-alex", run_id: "run_alex", actor: { id: "alex", name: "Alex" }, parts: [{ type: "text", text: "Write the launch announcement from the pricing sheet." }] },
    { type: "agent.tool_use", id: "t-alex", run_id: "run_alex", part: { type: "tool_call", call_id: "call_2", tool_name: "Read", args: { file_path: "/data/workspace/pricing-sheet.xlsx" } } },
  ].map((event, index) => ({ ...event, at: at(index), processed_at: at(index) }));
  return {
    "auth.state": { signedIn: true, email: "maya@acme.com", name: "Maya Chen", generation: 1, status: "signed-in", userId: "maya" },
    "threads.workspaces": { own: { slug: "acme", name: "Acme" }, workspaces: [{ slug: "acme", name: "Acme", role: "owner" }] },
    "settings.read": { name: "Maya Chen", email: "maya@acme.com", defaultBudgetUsd: null, emails: {}, ...account }, "settings.workspaceSlug": { slug: "acme" },
    "thisMac.machines": [{ id: "mac-maya", name: "Maya's MacBook Pro", online: true, thisMac: true, mounts: [] }],
    "members.list": { role: "owner", can: {}, workspace: { slug: "acme", name: "Acme" }, members: [], invites: [] },
    "chats.list": chats, "threads.list": { threads: chats, nextCursor: null },
    "threads.team": { team: [
      { id: "checkout", sessionId: "checkout", title: "Fix the checkout test", agentName: "Claude Code", agentType: "claude_code", updatedAt: at(9) },
      { id: "calls", sessionId: "calls", title: "Notes from today's customer calls", agentName: "Hermes", agentType: "hermes", updatedAt: at(4) },
    ], nextCursor: null },
    "local.list": [], "threads.open": LAUNCH, "threads.openTeam": LAUNCH,
    "sessions.history": { events, session: { id: "launch-plan", title: "Launch plan", status: "running" }, earlier: null },
    "sessions.runs": { viewer: { userId: "maya", sessionOwnerId: "maya", workspaceRole: "owner" }, status: "running",
      activeRuns: [{ run_id: "run_alex", status: "running", initiator_user_id: "alex" }],
      names: { maya: "Maya", alex: "Alex", sam: "Sam" } },
  };
}

/** A real cloud turn that ends handing its browser to the person: App Store Connect asked for an Apple sign-in. */
function handoffTurn() {
  const at = (index) => new Date(Date.parse("2026-11-11T11:07:43.000Z") + index * 2000).toISOString();
  const say = (id, text) => ({ type: "agent.message", id, messageId: id, text, parts: [{ type: "text", text }] });
  const run = (index, command, ok = true) => [
    { type: "agent.message", id: `c${index}`, messageId: `c${index}`, text: "", parts: [{ type: "tool_call", call_id: `x${index}`, tool_name: "command", args: { command, status: "inProgress" } }] },
    { type: "agent.message", id: `r${index}`, messageId: `r${index}`, text: "", parts: [{ type: "tool_result", call_id: `x${index}`, tool_name: "command", status: ok ? "ok" : "error", result: { command, status: ok ? "completed" : "failed", aggregatedOutput: ok ? "" : "actl: invalid JSON from server" } }] },
  ];
  const events = [
    { type: "user.message", id: "u-asc", content: [{ type: "text", text: "用 Chrome 打开 App Store Connect，看看我们 App 最新版本现在的审核状态，告诉我版本号和状态。只看，不要点任何提交、删除或保存按钮。用中文回答。" }] },
    { type: "session.status_running", id: "run-asc" },
    say("a1", "我会用 Chrome 只读查看 App 的最新版本号和审核状态，不点击提交、删除或保存。"),
    ...run(1, "/bin/bash -lc 'cat /data/home/.codex/skills/agent-browser/SKILL.md'"),
    say("a2", "我会按已安装的浏览器操作技能查看；先确认能否访问你 Mac 上的 Chrome。"),
    ...run(2, "actl capability list"), ...run(3, "actl --help"), ...run(4, "actl tool --help"), ...run(5, "actl tool list", false), ...run(6, "actl update"), ...run(7, "agent-browser --version"), ...run(8, "actl tool list", false),
    say("a3", "Mac 工具列表暂时无法读取。我会尝试当前会话的 Chrome，查看 App Store Connect 是否已登录。"),
    ...run(9, "agent-browser open https://appstoreconnect.apple.com/apps"), ...run(10, "agent-browser snapshot -i"), ...run(11, "agent-browser snapshot"),
    { type: "agent.message", id: "handoff-q-asc", messageId: "handoff-q-asc", source: "platform", text: "", parts: [{ type: "tool_call", call_id: "q-asc", tool_name: "ask_user", args: {
      kind: "browser_handoff", subject: "appstoreconnect.apple.com", requestId: "q-asc", allowFreeText: false,
      question: "The agent needs you in its browser on appstoreconnect.apple.com: App Store Connect 当前显示 Apple 账户登录页，需要你在浏览器中登录后才能只读查看 App 的版本号和审核状态。 Take over, finish that step, then hand the browser back.",
      options: [{ id: "done", label: "Done, hand back", description: "The agent continues from where you left the page." }, { id: "skip", label: "I can't do this", description: "The agent is told it could not be done." }] } }] },
    say("a4", "已打开 App Store Connect，但当前停在 Apple 账户登录页，尚无法确认版本号和审核状态。已发起浏览器接管，请你完成登录。\n\n未点击任何提交、删除或保存按钮。"),
    { type: "session.status_idle", id: "idle-asc", stop_reason: { type: "end_turn" } },
  ].map((event, index) => ({ ...event, at: at(index), processed_at: at(index) }));
  return { "sessions.history": { events, session: { id: "chat-long", title: "查看审核状态", status: "idle" }, earlier: null } };
}

/** The bridge answers that make `chat` the one open cloud chat, in the rail and when opened. */
function chatAnswers(chat) {
  return { "chats.list": [chat], "threads.list": { threads: [chat], nextCursor: null }, "threads.open": chat, "threads.openTeam": chat,
    "composer.engine": { llm: chat.llm, reasoningEffort: chat.reasoningEffort ?? null, project: null } };
}

/** The bridge calls a scenario can refuse once, beside the ones `ANSWERS` answers. */
export const SENDS = ["sessions.send"];
/** A tool call and its result, as the platform records them. */
function tool(callId, name, args, result) {
  return [
    { type: "agent.tool_use", id: `u-${callId}`, part: { type: "tool_call", call_id: callId, tool_name: name, args } },
    { type: "agent.tool_result", id: `r-${callId}`, part: { type: "tool_result", call_id: callId, tool_name: name, status: "ok", result } },
  ];
}

/** The cloud chat's history holding these calls after one person's turn. */
function historyOf(calls) {
  const events = [{ type: "user.message", id: "m1", parts: [{ type: "text", text: "Update the pricing page and open a PR." }] }, ...calls.flat()]
    .map((event, at) => ({ ...event, processed_at: new Date(Date.parse("2026-11-08T12:00:00.000Z") + at * 1000).toISOString() }));
  return { events, session: { id: "chat-long", title: LONG_TITLE, status: "idle" }, earlier: null };
}

/** A finished turn in a chat set to Ask: the agent read the page it was asked about and answered, so the chat is not blank. */
function askModeTurn() {
  return historyOf([
    { type: "agent.tool_use", id: "t-read", part: { type: "tool_call", call_id: "read", tool_name: "Read", args: { file_path: "/data/workspace/app/pricing.tsx" } } },
    { type: "agent.tool_result", id: "r-read", part: { type: "tool_result", call_id: "read", tool_name: "Read", status: "ok", result: { text: "export function Pricing() {}" } } },
    { type: "agent.message", id: "a-plan", parts: [{ type: "text", text: "I read the pricing page. Next I'll add the annual toggle and open a PR; each change asks you first." }] },
    { type: "session.status_idle", id: "i-plan" },
  ]);
}

/** A routine as the platform lists it, for the automations scenario. */
function AUTOMATION(id, name, status, pausedReason) {
  return { id, name, description: null, status, paused_reason: pausedReason, archived_at: null, owner_kind: "person", metadata: {},
    target: { type: "new_session", agent: "agent_preview", reuse_session: true }, initial_events: [{ type: "user.message", content: [{ type: "text", text: name }] }],
    schedule: { type: "cron", expression: "0 9 * * 1-5", timezone: "America/Los_Angeles", last_run_at: null, upcoming_runs_at: status === "active" ? ["2026-11-10T17:00:00.000Z"] : [] }, budget: null,
    created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z" };
}

/**
 * What a scenario makes of one bridge call: `{ hang: true }` to never answer, `{ error }` to refuse, `{ failOnce }` to
 * refuse the first call and answer the rest, else null to answer from `ANSWERS`.
 */
export function scenarioOverride(scenario, method) {
  if (scenario.errors?.[method]) return { error: scenario.errors[method] };
  if (SENDS.includes(method) && scenario.send === "fail-once") return { failOnce: { code: "network", message: "Can't reach AgentSky. Check your connection and try again." } };
  if (method === "plugins.revisions" && scenario.pluginVersions === "error") return { error: { code: "network", message: "Fixture unavailable" } };
  if (method === "plugins.update" && scenario.pluginRestore === "conflict") return { error: { code: "revision_conflict", message: "Fixture conflict" } };
  if (method === "local.models" && scenario.catalog === "loading") return { hang: true };
  if (method === "composer.upload" && scenario.upload === "hang") return { hang: true };
  if (method === "local.models" && scenario.catalog === "error") return { error: { code: "network", message: "Model catalog unavailable" } };
  if (method === "local.lift" && scenario.lift === "fail") return { error: { code: "network", message: "Synthetic lift failure" } };
  return null;
}

/** The records the renderer reads from its storage before it starts, for a scenario: onboarding done, the new-chat place, and an experience draft when the scenario has one. */
export function scenarioStorage(scenario, now = Date.now()) {
  const records = { "agentsky:onboarded": "1", "agentsky.rail-scope": "everyone", "agentsky:new-chat-place": scenario.place };
  if (scenario.onboarding) delete records["agentsky:onboarded"];
  if (scenario.experience) records["draft:new"] = JSON.stringify({ text: "", expires: now + 24 * 60 * 60 * 1000, experience: scenario.experience, ownerEmail: PERSON });
  return { ...records, ...(scenario.storage ?? {}) };
}
