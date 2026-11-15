import { redactText } from "./redact.mjs";
import { clockTime, t } from "./i18n.mjs";

const SHELL_TOOLS = /^(?:bash|shell|sh|zsh|terminal|run_terminal_cmd|run_shell_command|exec_command|execute_command|command|local_shell|exec|run|process)$/i;

const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const text = (value) => (typeof value === "string" && value ? redactText(value) : null);

/** Whether a tool runs shell commands, as the web's renderer names them. */
export function isShellTool(name) {
  return SHELL_TOOLS.test(String(name ?? "").trim());
}

/** A single `sky routine` invocation: its operation and the routine it names; a compound command line is not one. */
export function routineCommand(args) {
  const command = record(args).command ?? record(args).cmd;
  if (typeof command !== "string") return null;
  const match = /^\s*sky\s+routine\s+(create|list|show|run|pause|unpause|archive)(?:\s|$)/.exec(command);
  if (!match || /[;&|<>`\n]|\$\(/.test(command)) return null;
  const id = /^(?:show|run|pause|unpause|archive)$/.test(match[1])
    ? /^\s*(rtn_[a-zA-Z0-9_-]+)(?:\s|$)/.exec(command.slice(match[0].length))?.[1] : undefined;
  return { operation: match[1], ...(id ? { id } : {}) };
}

/** The routine a `sky routine` call acted on: the one it named, or the one `create` printed. */
export function routineReceiptId(args, result) {
  const command = routineCommand(args);
  if (!command) return undefined;
  if (command.id) return command.id;
  if (command.operation !== "create") return undefined;
  const fields = record(result);
  const output = [fields.output, fields.stdout, fields.text, fields.message].find((value) => typeof value === "string");
  return output ? /^Created (rtn_[a-zA-Z0-9_-]+)\s*$/m.exec(output)?.[1] : undefined;
}

/** Whether a tool call schedules work: Claude Code's cron and wakeup tools, Codex's automation tool, or `sky routine`. */
export function isScheduleTool(name, args) {
  return /^(?:croncreate|cronlist|crondelete|schedulewakeup|(?:mcp__codex_app__|codex_app\.)?automation_update)$/i.test(String(name ?? ""))
    || (isShellTool(name) && routineCommand(args) !== null);
}

function ruleText(value) {
  const rule = text(value);
  if (!rule) return null;
  const parts = Object.fromEntries(rule.replace(/^RRULE:/, "").split(";").map((part) => part.split("=")));
  if (Object.keys(parts).some((key) => !["FREQ", "INTERVAL", "BYHOUR", "BYMINUTE", "BYDAY", "BYSECOND"].includes(key))) return rule;
  if (parts.BYSECOND && parts.BYSECOND !== "0") return rule;
  const interval = Number(parts.INTERVAL ?? 1);
  if (!Number.isInteger(interval) || interval < 1) return rule;
  if ((parts.FREQ === "MINUTELY" || parts.FREQ === "HOURLY") && !parts.BYHOUR && !parts.BYMINUTE && !parts.BYDAY) {
    const unit = parts.FREQ === "MINUTELY" ? "minute" : "hour";
    return `Every ${interval === 1 ? unit : `${interval} ${unit}s`}`;
  }
  if (/^\d{1,2}$/.test(parts.BYHOUR ?? "") && /^\d{1,2}$/.test(parts.BYMINUTE ?? "")) {
    const hour = Number(parts.BYHOUR);
    const minute = Number(parts.BYMINUTE);
    if (hour >= 24 || minute >= 60) return rule;
    const at = clockTime(hour, minute);
    if (parts.FREQ === "DAILY" && !parts.BYDAY) return interval === 1 ? t("Every day at {time}", { time: at }) : t("Every {count} days at {time}", { count: interval, time: at });
    const days = { MO: "Mondays", TU: "Tuesdays", WE: "Wednesdays", TH: "Thursdays", FR: "Fridays", SA: "Saturdays", SU: "Sundays" };
    if (parts.FREQ === "WEEKLY" && interval === 1 && days[parts.BYDAY]) return t("{when} at {time}", { when: t(days[parts.BYDAY]), time: at });
  }
  return rule;
}

function oneTime(value) {
  if (!value) return null;
  const match = value.match(/^(\d{1,2}) (\d{1,2}) (\d{1,2}) (\d{1,2}) \*$/);
  if (!match) return value;
  const [, minute, hour, day, month] = match.map(Number);
  const date = new Date(Date.UTC(2000, month - 1, day, hour, minute));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || hour > 23 || minute > 59) return value;
  const label = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(date);
  return t("{time} · Agent’s local time", { time: label });
}

/**
 * What a recorded schedule call says, as the web's Automations tab reads it,
 * without claiming a historical job is still active: the action, a title, the
 * schedule in words, its kind, how long it lives, and whether it failed, was
 * confirmed or only proposed.
 */
export function scheduleSummary(item) {
  const args = record(item.args);
  const result = item.result === undefined || item.result === null ? null : record(item.result);
  const done = item.outcome !== undefined;
  const status = item.outcome === "error" ? "error" : item.outcome === "ok" ? "ok" : done ? "settled" : "running";
  const snapshot = record(result?.snapshot);
  const name = String(item.name ?? "").toLowerCase();
  const isWakeup = name === "schedulewakeup";
  const isCron = name.startsWith("cron");
  const mode = isWakeup && args.stop === true ? "stop" : name === "croncreate" || isWakeup ? "create" : name === "crondelete" ? "delete"
    : name === "cronlist" ? "list" : text(result?.mode) ?? text(args.mode);
  const output = text(result?.output) ?? text(result?.text) ?? text(result?.message);
  const hasResult = !!result && Object.values(result).some((value) => value !== undefined && value !== null && value !== "");
  const failed = status === "error";
  const confirmed = done && status === "ok" && hasResult;
  const action = !done ? mode === "list" || mode === "view" ? "Loading schedule…" : mode === "delete" ? "Deleting schedule…" : mode === "stop" ? "Stopping wakeup…" : "Scheduling…" : failed ? "Schedule failed"
    : !confirmed ? "No result recorded"
    : mode === "stop" ? "Stopped" : mode === "delete" ? "Deleted" : mode === "create" ? "Created"
    : mode === "update" ? "Updated" : mode === "suggested_create" || mode === "suggested_update" ? "Proposed"
    : "Automations";
  const title = isWakeup ? (args.stop === true ? null : text(args.reason)) ?? "Thread wakeup" : text(snapshot.name) ?? text(args.name) ?? text(args.prompt)?.split("\n")[0]
    ?? (mode === "list" ? "Automations" : args.kind === "heartbeat" ? "Thread wakeup" : "Automation");
  const recordedDelay = confirmed ? output?.match(/^Next wakeup scheduled for [^\n]+? \(in (\d+)s\)/)?.[1] : null;
  const recordedCron = (confirmed && output?.match(/^Scheduled (?:recurring |one-shot )?(?:job|task) \S+ \(([^\n]+?)\)\./)?.[1]) || text(args.cron);
  const schedule = isCron
    ? args.recurring === false ? oneTime(recordedCron) : recordedCron
    : isWakeup ? args.stop === true ? null : recordedDelay ? t("After {count} seconds", { count: recordedDelay })
      : typeof args.delaySeconds === "number" && Number.isFinite(args.delaySeconds) ? t("Requested delay: {count} seconds", { count: args.delaySeconds }) : null
      : ruleText(snapshot.rrule ?? args.rrule);
  const kind = isWakeup ? "Next wakeup" : isCron ? args.recurring === false ? "One-time" : args.recurring === true ? "Recurring" : null
    : args.kind === "heartbeat" || snapshot.kind === "heartbeat" ? "Thread wakeup" : null;
  const lifetime = confirmed && isCron && output?.includes("Session-only")
    ? `Session-only${output.includes("Auto-expires after 7 days.") ? " · Expires after 7 days" : ""}` : null;
  const proposed = confirmed && (mode === "suggested_create" || mode === "suggested_update");
  const prompt = kind === "Next wakeup" ? args.stop === true ? null : text(args.reason) : text(snapshot.prompt) ?? text(args.prompt);
  const notifications = "notificationPolicy" in snapshot ? snapshot.notificationPolicy === "failed_runs_only" ? "Failed runs only" : "Important updates" : null;
  return { action, title, schedule, kind, lifetime, failed, confirmed, proposed, prompt, notifications, done };
}

function words(command) {
  const tokens = [];
  let word = "";
  let quote = "";
  let started = false;
  for (let at = 0; at < command.length; at += 1) {
    const char = command[at];
    if (char === "`" || (char === "$" && command[at + 1] === "(")) return null;
    if (char === "\\" && quote !== "'") {
      at += 1;
      if (at >= command.length) return null;
      if (command[at] !== "\n") { word += command[at]; started = true; }
      continue;
    }
    if (quote) { if (char === quote) quote = ""; else word += char; started = true; continue; }
    if (char === '"' || char === "'") { quote = char; started = true; continue; }
    if (/[;&|<>\n]/.test(char)) return null;
    if (/\s/.test(char)) { if (started) tokens.push(word); word = ""; started = false; } else { word += char; started = true; }
  }
  if (quote) return null;
  if (started) tokens.push(word);
  return tokens;
}

/** An explicit `curl` to the public automation API (routines, routine runs, webhooks): what it did and to which one. */
export function automationRequest(name, args) {
  if (!isShellTool(name)) return null;
  const command = record(args).command ?? record(args).cmd;
  if (typeof command !== "string") return null;
  const tokens = words(command);
  if (!tokens || tokens.shift() !== "curl") return null;
  let method = "GET";
  let explicit = false;
  let body = false;
  const urls = [];
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at];
    if (token === "-X" || token === "--request") { at += 1; method = tokens[at] ?? ""; explicit = true; }
    else if (/^-X.+/.test(token)) { method = token.slice(2); explicit = true; }
    else if (["-d", "--data", "--data-raw", "--data-binary", "--json"].includes(token)) { at += 1; if (at >= tokens.length) return null; body = true; }
    else if (["-H", "--header", "-u", "--user"].includes(token)) { at += 1; if (at >= tokens.length) return null; }
    else if (token === "--url") { at += 1; if (at >= tokens.length) return null; urls.push(tokens[at]); }
    else if (/^-[sSf]+$/.test(token) || ["--silent", "--show-error", "--fail", "--fail-with-body"].includes(token)) continue;
    else if (token.startsWith("-")) return null;
    else urls.push(token);
  }
  if (urls.length !== 1) return null;
  if (body && !explicit) method = "POST";
  if (!URL.canParse(urls[0])) return null;
  const url = new URL(urls[0]);
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const prefix = url.hostname === "api.agentsky.dev" ? "/v1/" : ["agentsky.dev", "platform.agentsky.dev"].includes(url.hostname) ? "/api/v1/" : null;
  if (!prefix || !url.pathname.startsWith(prefix)) return null;
  const [resource, id, action, ...extra] = url.pathname.slice(prefix.length).replace(/\/$/, "").split("/");
  if (!["routines", "routine-runs", "webhooks"].includes(resource) || extra.length) return null;
  let operation;
  if (method === "GET" && !action) operation = id ? "Viewed" : "Listed";
  if (resource !== "routine-runs") {
    if (method === "POST" && !id) operation = "Created";
    if (method === "PATCH" && id && !action) operation = "Updated";
  }
  if (resource === "webhooks" && method === "DELETE" && id && !action) operation = "Deleted";
  if (resource === "routines" && method === "POST" && id) operation = { pause: "Paused", unpause: "Resumed", archive: "Archived", run: "Run requested" }[action];
  return operation ? { resource, operation, ...(id ? { id } : {}) } : null;
}

function decoded(value, depth = 0) {
  if (depth > 4) return null;
  if (typeof value === "string") {
    try { return decoded(JSON.parse(value), depth + 1); } catch { return null; }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  for (const key of ["output", "stdout", "text", "aggregatedOutput"]) {
    const nested = decoded(value[key], depth + 1);
    if (nested) return nested;
  }
  return ["output", "stdout", "text", "aggregatedOutput"].some((key) => key in value) ? null : value;
}

/** The routine an automation API call confirmed, when its response names one. */
export function automationRoutineId(item) {
  const request = automationRequest(item.name, item.args);
  if (!request || request.resource !== "routines" || item.outcome !== "ok") return null;
  const response = decoded(item.result);
  const routine = record(response?.routine ?? response);
  return typeof routine.id === "string" && routine.id.startsWith("rtn_") ? routine.id : request.id ?? null;
}

/** Whether a call belongs on the Automations tab: a schedule call or an automation API request. */
export function isAutomationCall(item) {
  return item.kind === "tool" && (isScheduleTool(item.name, item.args) || automationRequest(item.name, item.args) !== null);
}
