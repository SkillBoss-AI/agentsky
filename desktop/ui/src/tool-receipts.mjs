import { toolFamily } from "./thread.mjs";
import { clockTime, t } from "./i18n.mjs";

const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const text = (value) => (typeof value === "string" && value.trim() ? value : null);

/** A tool call's result as a record: a bare string answer becomes its `output`. */
export function resultRecord(result) {
  if (typeof result === "string") return { output: result };
  return record(result);
}

/** The web's renderer props read from one Mac tool row: what was asked, what came back, whether it ended and how. */
export function receiptOf(step) {
  return {
    toolName: String(step.name ?? ""),
    args: record(step.args),
    result: step.outcome === undefined && step.result === undefined ? null : resultRecord(step.result),
    done: step.outcome !== undefined,
    status: step.outcome === "error" ? "error" : step.outcome === "ok" ? "ok" : step.outcome === "cancelled" ? "cancelled" : null,
  };
}

const hasResult = (result) => Boolean(result) && Object.values(result).some((value) => value !== undefined && value !== null && value !== "");
const isShellCall = (name, args) => toolFamily(name, args) === "terminal";

/** A single `sky routine` invocation, with the routine it names; a compound command line is not one. */
export function routineCommand(args) {
  const command = args?.command ?? args?.cmd;
  if (typeof command !== "string") return null;
  const match = /^\s*sky\s+routine\s+(create|list|show|run|pause|unpause|archive)(?:\s|$)/.exec(command);
  if (!match || /[;&|<>`\n]|\$\(/.test(command)) return null;
  const id = /^(?:show|run|pause|unpause|archive)$/.test(match[1])
    ? /^\s*(rtn_[a-zA-Z0-9_-]+)(?:\s|$)/.exec(command.slice(match[0].length))?.[1] : undefined;
  return { operation: match[1], ...(id ? { id } : {}) };
}

/** The routine a `sky routine` receipt is about: the one it names, or the one `create` reported. */
export function routineReceiptId(args, result) {
  const command = routineCommand(args);
  if (!command) return undefined;
  if (command.id) return command.id;
  if (command.operation !== "create") return undefined;
  const output = result?.output ?? result?.text ?? result?.message;
  return typeof output === "string" ? /^Created (rtn_[a-zA-Z0-9_-]+)\s*$/m.exec(output)?.[1] : undefined;
}

/** A tool call the web draws as a schedule card: Cron and wakeup tools, Codex's automation tool, and a shell `sky routine` command. */
export function isScheduleTool(name, args) {
  return /^(?:croncreate|cronlist|crondelete|schedulewakeup|(?:mcp__codex_app__|codex_app\.)?automation_update)$/i.test(String(name ?? ""))
    || (isShellCall(name, args) && routineCommand(args) !== null);
}

function scheduleText(value) {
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

function oneTimeSchedule(value) {
  if (!value) return null;
  const match = value.match(/^(\d{1,2}) (\d{1,2}) (\d{1,2}) (\d{1,2}) \*$/);
  if (!match) return value;
  const [, minute, hour, day, month] = match.map(Number);
  const date = new Date(Date.UTC(2000, month - 1, day, hour, minute));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || hour > 23 || minute > 59) return value;
  const label = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(date);
  return t("{time} · Agent’s local time", { time: label });
}

function scheduleSummary({ toolName, args, result, status, done }) {
  const snapshot = record(result?.snapshot);
  const name = toolName.toLowerCase();
  const isWakeup = name === "schedulewakeup";
  const isCron = name.startsWith("cron");
  const mode = isWakeup && args.stop === true ? "stop" : name === "croncreate" || isWakeup ? "create" : name === "crondelete" ? "delete"
    : name === "cronlist" ? "list" : text(result?.mode) ?? text(args.mode);
  const output = text(result?.output) ?? text(result?.text) ?? text(result?.message);
  const failed = status === "error";
  const confirmed = done && status === "ok" && hasResult(result);
  const action = !done ? (mode === "list" || mode === "view" ? "Loading schedule…" : mode === "delete" ? "Deleting schedule…" : mode === "stop" ? "Stopping wakeup…" : "Scheduling…")
    : failed ? "Schedule failed"
    : !confirmed ? "No result recorded"
    : mode === "stop" ? "Stopped" : mode === "delete" ? "Deleted" : mode === "create" ? "Created"
    : mode === "update" ? "Updated" : mode === "suggested_create" || mode === "suggested_update" ? "Proposed"
    : "Automations";
  const title = isWakeup ? (args.stop === true ? null : text(args.reason)) ?? "Thread wakeup"
    : text(snapshot.name) ?? text(args.name) ?? text(args.prompt)?.split("\n")[0]
      ?? (mode === "list" ? "Automations" : args.kind === "heartbeat" ? "Thread wakeup" : "Automation");
  const recordedDelay = confirmed ? output?.match(/^Next wakeup scheduled for [^\n]+? \(in (\d+)s\)/)?.[1] : null;
  const recordedCron = (confirmed && output?.match(/^Scheduled (?:recurring |one-shot )?(?:job|task) \S+ \(([^\n]+?)\)\./)?.[1]) || text(args.cron);
  const schedule = isCron
    ? (args.recurring === false ? oneTimeSchedule(recordedCron) : recordedCron)
    : isWakeup ? (args.stop === true ? null : recordedDelay ? t("After {count} seconds", { count: recordedDelay })
      : typeof args.delaySeconds === "number" && Number.isFinite(args.delaySeconds) ? t("Requested delay: {count} seconds", { count: args.delaySeconds }) : null)
      : scheduleText(snapshot.rrule ?? args.rrule);
  const kind = isWakeup ? "Next wakeup" : isCron ? (args.recurring === false ? "One-time" : args.recurring === true ? "Recurring" : null)
    : args.kind === "heartbeat" || snapshot.kind === "heartbeat" ? "Thread wakeup" : null;
  const proposed = confirmed && (mode === "suggested_create" || mode === "suggested_update");
  return { action, title, schedule, kind, failed, confirmed, proposed };
}

/**
 * What a schedule card says, as the web's ScheduleToolCard words it: a title,
 * one line under it, whether it failed, whether it is still running, and for
 * a `sky routine` receipt the routine it names, which only a confirmed
 * receipt earns a live lookup for.
 */
export function scheduleCard(step) {
  const props = receiptOf(step);
  const routine = routineCommand(props.args);
  if (routine) {
    const output = props.result?.output ?? props.result?.text;
    const failed = props.status === "error" || (typeof output === "string" && /^Run \S+ failed:/m.test(output));
    const confirmed = props.done && props.status === "ok" && hasResult(props.result) && !failed;
    const id = routineReceiptId(props.args, props.result) ?? null;
    return {
      title: t("Automations"),
      subtitle: failed ? t("Schedule operation failed") : !props.done ? t("Updating schedule…") : !confirmed ? t("No result recorded") : t("Open to view automations"),
      failed,
      pending: !props.done,
      routineId: confirmed ? id : null,
    };
  }
  const summary = scheduleSummary(props);
  const subtitle = summary.failed ? "Schedule failed" : !summary.confirmed ? summary.action
    : summary.proposed ? t("Proposed · {schedule}", { schedule: summary.schedule ?? t("not activated") })
    : summary.action === "Stopped" ? summary.action
    : summary.kind === "One-time" ? t("One-time · {schedule}", { schedule: summary.schedule ?? t(summary.action) }) : summary.schedule ?? summary.action;
  return { title: summary.title, subtitle, failed: summary.failed, pending: !props.done, routineId: null };
}

function words(command) {
  const tokens = [];
  let word = "";
  let quote = "";
  let started = false;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (char === "`" || (char === "$" && command[index + 1] === "(")) return null;
    if (char === "\\" && quote !== "'") {
      index += 1;
      if (index >= command.length) return null;
      if (command[index] !== "\n") { word += command[index]; started = true; }
      continue;
    }
    if (quote) {
      if (char === quote) quote = "";
      else word += char;
      started = true;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; started = true; continue; }
    if (/[;&|<>\n]/.test(char)) return null;
    if (/\s/.test(char)) {
      if (started) tokens.push(word);
      word = "";
      started = false;
    } else {
      word += char;
      started = true;
    }
  }
  if (quote) return null;
  if (started) tokens.push(word);
  return tokens;
}

const ROUTINE_ACTIONS = { pause: "Paused", unpause: "Resumed", archive: "Archived", run: "Run requested" };

/** A plain `curl` to AgentSky's public routines, routine-runs or webhooks API, read as the operation it asks for; anything else is null. */
export function automationRequest(name, args) {
  if (!isShellCall(name, args)) return null;
  const command = args?.command ?? args?.cmd;
  if (typeof command !== "string") return null;
  const tokens = words(command);
  if (!tokens || tokens.shift() !== "curl") return null;
  let method = "GET";
  let explicitMethod = false;
  let body = false;
  const urls = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === "-X" || token === "--request") { method = tokens[++index] ?? ""; explicitMethod = true; }
    else if (/^-X.+/.test(token)) { method = token.slice(2); explicitMethod = true; }
    else if (["-d", "--data", "--data-raw", "--data-binary", "--json"].includes(token)) { if (++index >= tokens.length) return null; body = true; }
    else if (["-H", "--header", "-u", "--user"].includes(token)) { if (++index >= tokens.length) return null; }
    else if (token === "--url") { if (++index >= tokens.length) return null; urls.push(tokens[index]); }
    else if (/^-[sSf]+$/.test(token) || ["--silent", "--show-error", "--fail", "--fail-with-body"].includes(token)) continue;
    else if (token.startsWith("-")) return null;
    else urls.push(token);
  }
  if (urls.length !== 1) return null;
  if (body && !explicitMethod) method = "POST";
  let url;
  try { url = new URL(urls[0]); } catch { return null; }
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
  if (resource === "routines" && method === "POST" && id) operation = ROUTINE_ACTIONS[action];
  return operation ? { resource, operation, ...(id ? { id } : {}) } : null;
}

/** The JSON body an API call printed, unwrapped from the shell's output envelopes; arbitrary shell output is not one. */
export function automationResponse(result) {
  if (!result) return null;
  const decode = (value, depth = 0) => {
    if (depth > 4) return null;
    if (typeof value === "string") {
      try { return decode(JSON.parse(value), depth + 1); } catch { return null; }
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    for (const key of ["output", "stdout", "text", "aggregatedOutput"]) {
      const nested = decode(value[key], depth + 1);
      if (nested) return nested;
    }
    return ["output", "stdout", "text", "aggregatedOutput"].some((key) => key in value) ? null : value;
  };
  return decode(result);
}

function fields(value) {
  const schedule = record(value.schedule);
  const error = record(value.error);
  const target = record(value.target);
  const pairs = [
    ["ID", value.id], ["Name", value.name], ["Status", value.archived_at ? "Archived" : value.status],
    ["Schedule", schedule.expression], ["Timezone", schedule.timezone],
    ["Target", target.session_id ?? target.agent], ["Automation", value.routine_id],
    ["Chat", value.session_id], ["Error", error.message ?? (typeof value.error === "string" ? value.error : undefined)],
    ["Trigger", record(value.trigger_context).type], ["Created", value.created_at],
    ["Subscribed events", Array.isArray(value.events) ? value.events.filter((event) => typeof event === "string").join(", ") : undefined],
    ["Failed deliveries", typeof value.failure_count === "number" ? String(value.failure_count) : undefined],
  ];
  return pairs.flatMap(([label, shown]) => (text(shown) ? [[label, shown]] : []));
}

/** What an automation API receipt shows, as the web's AutomationApiActivity reads it; null when the call is not one. */
export function automationReceipt(step) {
  const props = receiptOf(step);
  const request = automationRequest(props.toolName, props.args);
  if (!request) return null;
  const response = automationResponse(props.result);
  const failed = props.status === "error" || Boolean(response?.error);
  const singular = request.resource === "webhooks" ? response?.webhook : request.resource === "routine-runs" || request.operation === "Run requested" ? response?.run : response?.routine;
  const collection = request.resource === "webhooks" ? response?.webhooks : response?.items;
  const rows = singular ? [record(singular)] : Array.isArray(collection) ? collection.map(record) : [];
  const recognized = request.operation === "Deleted" ? response?.ok === true
    : request.operation === "Listed" ? Array.isArray(collection) && rows.every((row) => typeof row.id === "string" && row.id.length > 0)
    : typeof record(singular).id === "string" && Boolean(record(singular).id);
  const confirmed = props.done && props.status === "ok" && recognized && !failed;
  const title = request.resource === "webhooks" ? "Webhook subscriptions" : request.resource === "routine-runs" ? "Automation runs" : "Automations";
  const state = !props.done ? "Running" : failed ? "Failed" : confirmed ? request.operation : "No result recorded";
  const feedback = text(record(response?.error).message) ?? text(response?.error) ?? (failed ? text(step.failure) : null);
  const routineId = record(response?.routine).id;
  const empty = request.resource === "webhooks" ? t("webhook subscriptions") : request.resource === "routine-runs" ? t("runs") : t("automations");
  return { request, rows: rows.map(fields), confirmed, failed, title, state, feedback, empty, done: props.done, routineId: typeof routineId === "string" ? routineId : null };
}

const HOOK_EVENTS = {
  presessionstart: t("Before session start"),
  sessionstart: t("Session start"),
  userpromptsubmit: t("Message submitted"),
  pretooluse: t("Before tool call"),
  posttooluse: t("After tool call"),
  stop: t("Turn end"),
  sessionend: t("Session end"),
};

function eventTitle(value) {
  const name = text(value);
  return name ? HOOK_EVENTS[name.split(":")[0].toLowerCase()] : undefined;
}

function outputFeedback(value) {
  const said = text(value);
  if (!said) return null;
  try {
    const output = JSON.parse(said);
    if (output && typeof output === "object") return text(output.systemMessage) ?? text(output.reason);
  } catch {}
  return said;
}

/** A hook run the agent's harness reports as a tool call named `hook`. */
export function isHookTool(name) {
  return /^hook$/i.test(String(name ?? ""));
}

/** What a hook row shows, as the web's HookActivity reads it: what ran, how it ended, and what it said. */
export function hookReceipt(step) {
  const props = receiptOf(step);
  const result = props.result && Array.isArray(props.result.entries)
    ? { ...props.result, entries: props.result.entries.filter((entry) => entry?.kind !== "context") }
    : props.result;
  const native = text(props.result?.status);
  const stopped = native === "stopped" || native === "cancelled";
  const skipped = native === "skipped";
  const failed = !stopped && !skipped && props.status === "error";
  const state = !props.done ? "Running" : native === "blocked" ? "Blocked"
    : native === "timed_out" ? "Timed out"
    : skipped ? "Skipped"
    : stopped ? "Stopped"
    : failed ? "Failed" : props.status === "ok" && native === "completed" ? "Completed" : "No result recorded";
  const title = text(props.result?.statusMessage) ?? text(props.args.statusMessage)
    ?? eventTitle(props.args.eventName) ?? eventTitle(props.args.hook_name)
    ?? text(props.args.eventName) ?? text(props.args.hook_name) ?? "Hook";
  const entries = Array.isArray(result?.entries) ? result.entries.map((entry) => text(entry?.text)).filter(Boolean) : [];
  const fallback = stopped ? null : text(result?.stderr) ?? outputFeedback(result?.output) ?? outputFeedback(result?.stdout) ?? text(result?.error)
    ?? (native === "timed_out" ? t("The command ran past its time limit and was stopped.") : failed ? text(step.failure) : null);
  return { title, state, failed, done: props.done, feedback: entries.length ? entries : fallback ? [fallback] : [] };
}
