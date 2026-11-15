"use strict";

/**
 * Notices when this Mac, or the plan its local agents run on, is about to stop a chat that runs here: the disk
 * is running out, memory is short, the battery is running out, or the Claude or ChatGPT plan has nearly used its
 * limit. The person is told what is wrong, what it will do to the chat here, and what they can do about it. Money is
 * never part of that notice: credit is asked for only when the cloud refuses a move. A disk over 90% full, critical
 * memory, a reached plan limit, a dying battery or sleep move unfinished chats on their own, except one that needs
 * this Mac (`staysOnThisMac`), unless the cloud balance is known to be $0 — see `leaveAction`. A chat that does not
 * move keeps running here, so a failed move is never reported as a stop: the person hears about the pressure itself,
 * and only when it needs them.
 *
 * Readers take their system calls as arguments so the thresholds are tested without a real Mac.
 */

const fs = require("node:fs");
const os = require("node:os");
const { execFile } = require("node:child_process");
const { describeLocalRun } = require("../shared/local-run.cjs");

const GB = 1024 ** 3;
const QUIET_MS = 6 * 60 * 60_000;
const TOLD_QUIET_MS = 24 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const NEARLY_USED_UP = 0.9;
const LEVELS = { ok: 0, warn: 1, critical: 2 };
const WINDOW = { five_hour: "5-hour", seven_day: "weekly", seven_day_opus: "weekly", seven_day_sonnet: "weekly" };

function run(command, args, exec) {
  return new Promise((resolve) => {
    exec(command, args, { timeout: 5000 }, (error, stdout) => resolve(error ? null : String(stdout)));
  });
}

const AUTOMATIC_MOVE_GRACE_MS = 2 * 60_000;

/**
 * The disk that holds the home folder. `full` (over 90% used, or under 3 GB free when its size is unknown) is when chats
 * move to the cloud; `level` is how close the disk is to actually running out: critical under 3 GB free, warn under 10 GB.
 */
function diskLevel({ statfs = fs.statfsSync, folder = os.homedir() } = {}) {
  let stats;
  try { stats = statfs(folder); } catch { return { level: "ok", full: false }; }
  const freeBytes = Number(stats.bavail) * Number(stats.bsize);
  const totalBytes = Number(stats.blocks) * Number(stats.bsize);
  const full = totalBytes > 0 ? freeBytes < totalBytes * 0.1 : freeBytes < 3 * GB;
  const level = freeBytes < 3 * GB ? "critical" : freeBytes < 10 * GB ? "warn" : "ok";
  return { level, full, freeBytes };
}

/** Below these shares of free memory a pressure level counts: macOS's level alone spikes while half the memory is free. */
const MEMORY_WARN_FREE = 20;
const MEMORY_CRITICAL_FREE = 10;

/**
 * macOS's own memory pressure (1 normal, 2 warn, 4 critical), held against the share of memory free
 * (`kern.memorystatus_level`, the figure `memory_pressure` prints). The level alone reached 2 and 4 on a Mac with
 * 50% free, and every chat on it was moved to the cloud; a level now counts only while free memory is below 20%
 * (warn) or 10% (critical). Without the share, the level alone decides. `os.freemem` means little on macOS.
 */
async function memoryLevel({ exec = execFile } = {}) {
  const out = await run("/usr/sbin/sysctl", ["-n", "kern.memorystatus_vm_pressure_level", "kern.memorystatus_level"], exec);
  const [pressure, free] = String(out ?? "").trim().split(/\s+/).map(Number);
  const freePercent = Number.isFinite(free) && free >= 0 && free <= 100 ? free : null;
  const critical = pressure >= 4 && (freePercent === null || freePercent < MEMORY_CRITICAL_FREE);
  const warn = pressure >= 2 && (freePercent === null || freePercent < MEMORY_WARN_FREE);
  return { level: critical ? "critical" : warn ? "warn" : "ok", ...(freePercent === null ? {} : { freePercent }) };
}

/** The battery as `pmset` reports it; null on a Mac without one or when it cannot be read. */
async function battery({ exec = execFile } = {}) {
  const out = await run("/usr/bin/pmset", ["-g", "batt"], exec);
  const match = String(out ?? "").match(/(\d+)%;\s*([a-z ]+);/i);
  if (!match) return null;
  return { percent: Number(match[1]), charging: !/discharging/i.test(match[2]) };
}

/**
 * The plan a local run's limit belongs to ("Claude", "ChatGPT"), and the agent whose sign-in pays for it. A harness
 * running the other provider's model (Claude Code on GPT-6.1 Sol, Codex on Claude Opus 5.5) spends that provider's
 * plan through the other agent's login, so a limit it hits is that plan's, not the harness's own.
 */
function planOf(harness, model = null) {
  const { plan, signInAgent } = describeLocalRun({ harness, model });
  return { plan, signInAgent };
}

/**
 * A plan-limit signal from a local run (`local.plan_limit`) as a level: the limit reached is critical, and 90% used
 * warns. The CLI's own warning also fires early, on pace (25% of a week used on its first day), and says nothing is
 * about to stop, so it only counts when it comes without a number. The run's `plan` and `signInAgent` (its
 * descriptor, `describeLocalRun`) name the plan the limit belongs to; a signal without them is read from the run's
 * harness and `model`.
 */
function planLevel(event) {
  if (!event || event.type !== "local.plan_limit") return null;
  const used = typeof event.utilization === "number" ? event.utilization : null;
  const level = event.status === "rejected" ? "critical" : (used !== null ? used >= NEARLY_USED_UP : event.status === "allowed_warning") ? "warn" : "ok";
  const spends = event.plan && event.signInAgent ? { plan: event.plan, signInAgent: event.signInAgent } : planOf(event.harness, event.model);
  return { level, harness: event.harness, model: event.model ?? null, ...spends, utilization: used, window: event.window ?? null, resetsAt: event.resetsAt ?? null };
}

function gb(bytes) {
  return `${(bytes / GB).toFixed(1)} GB`;
}

function resetTime(resetsAt, locale) {
  if (!resetsAt) return "";
  const at = new Date(typeof resetsAt === "number" && resetsAt < 1e12 ? resetsAt * 1000 : resetsAt);
  if (Number.isNaN(at.getTime())) return "";
  const clock = { hour: "numeric", minute: "2-digit" };
  return at.toLocaleString(locale, at.getTime() - Date.now() > DAY_MS ? { weekday: "short", ...clock } : clock);
}

const STORAGE_SETTINGS = "x-apple.systempreferences:com.apple.settings.Storage";

function english(text, values) {
  return values ? text.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match)) : text;
}

/**
 * The name of the person's plan ("Claude", "ChatGPT") that pays for `agentType` in the cloud, or null when the cloud
 * run would use credits, as the composer options say (`paid_by`): for `model`, the model the chat moves with, when the
 * options list it, else for the agent's default model. Nothing here works out which plan runs which model.
 */
function cloudPlanName(agentType, agents, model = null) {
  const agent = (Array.isArray(agents) ? agents : []).find((entry) => entry?.agentType === agentType);
  const listed = model && Array.isArray(agent?.models) ? agent.models.find((entry) => entry?.id === model) : null;
  const paidBy = listed ? listed.paid_by : agent?.paid_by;
  return paidBy?.payer === "account" && typeof paidBy.name === "string" ? paidBy.name : null;
}

/** The plan a plan-limit detail names: its own `plan`, or the one its harness and model spend. */
function detailPlan(detail) {
  return detail?.plan ?? planOf(detail?.harness, detail?.model).plan;
}

/** Whether moving a chat stopped by its plan's limit would land on that same plan. */
function sameLimitInCloud(kind, detail, cloudPlan) {
  return kind === "plan" && Boolean(cloudPlan) && cloudPlan === detailPlan(detail);
}

function costNote({ cloudPlan, cloudEmpty, localCredits }, t) {
  if (cloudPlan) return localCredits ? t("In the cloud it uses your {plan} plan; on this Mac it uses AgentSky credits.", { plan: cloudPlan }) : t("In the cloud it uses your {plan} plan.", { plan: cloudPlan });
  if (cloudEmpty) return t("Your cloud balance is $0 — you'll be asked to add credits to continue there.");
  return localCredits ? t("It uses AgentSky credits on this Mac and in the cloud.") : t("In the cloud it uses AgentSky credits.");
}

function planLines({ critical, detail, agentName, locale }, t) {
  const plan = detailPlan(detail);
  const window = WINDOW[detail.window] ? t(WINDOW[detail.window]) : null;
  const time = resetTime(detail.resetsAt, locale);
  const title = critical
    ? (window ? t("Your {plan} plan hit its {window} limit", { plan, window }) : t("Your {plan} plan hit its limit", { plan }))
    : (window ? t("Your {plan} plan is almost at its {window} limit", { plan, window }) : t("Your {plan} plan is almost at its limit", { plan }));
  if (critical) return { title, body: time ? t("{agent} can't continue on this Mac until {time}.", { agent: agentName, time }) : t("{agent} can't continue on this Mac until it resets.", { agent: agentName }) };
  const percent = detail.utilization ? Math.round(detail.utilization * 100) : null;
  const values = { agent: agentName, percent, time };
  const body = percent
    ? (time ? t("{percent}% used, resets at {time}. {agent} stops on this Mac when it runs out.", values) : t("{percent}% used. {agent} stops on this Mac when it runs out.", values))
    : (time ? t("Nearly used up, resets at {time}. {agent} stops on this Mac when it runs out.", values) : t("Nearly used up. {agent} stops on this Mac when it runs out.", values));
  return { title, body };
}

/**
 * What the person is told about one pressure on a chat running on this Mac: the problem with its number and what it
 * will do to the chat here. It never asks for money: the one action is "Continue in the cloud" when this chat can
 * continue there (`canLift`, the condition its row menu uses), "Free up space" for a full disk otherwise, or none.
 * `autoMove` says chats move by themselves at 10% battery (Settings › This Mac).
 * Credit is a later step, asked only if the cloud refuses the move; `cloudEmpty` (a balance known to be $0) only
 * adds one plain line saying so. `cloudPlan` names the connected plan that pays for the chat in the cloud, and the
 * cost line then names it instead of credits; `localCredits` says this Mac's runs use AgentSky credits too (an
 * API-key sign-in), so the line never calls them free. `t` translates the words (English when omitted). Null for `ok`.
 * A plan limit offers no move when that same plan would pay in the cloud: it has the same limit there.
 */
function pressureNotice({ kind, level, detail = {}, agentName = "The agent", canLift = false, autoMove = true, cloudEmpty = false, cloudPlan = null, localCredits = false, locale, t = english }) {
  if (level !== "warn" && level !== "critical") return null;
  const critical = level === "critical";
  const agent = agentName;
  let title;
  let body;
  if (kind === "disk") {
    title = critical ? t("This Mac is almost out of disk space") : t("This Mac is running low on disk space");
    const values = { free: gb(detail.freeBytes ?? 0), agent };
    body = critical ? t("{free} left. {agent} stops if the disk fills up.", values) : t("{free} left. {agent} may stop if the disk fills up.", values);
  } else if (kind === "memory") {
    title = critical ? t("This Mac is out of memory") : t("This Mac is low on memory");
    body = critical ? t("Close other apps, or macOS may close {agent}.", { agent }) : t("{agent} may slow down. Close other apps to free memory.", { agent });
  } else if (kind === "plan") {
    ({ title, body } = planLines({ critical, detail, agentName, locale }, t));
  } else if (kind === "battery") {
    title = t("This Mac's battery is at {percent}%", { percent: detail.percent });
    body = canLift && autoMove && !cloudEmpty ? t("At 10%, chats running on this Mac move to the cloud so they keep going.") : t("Plug in this Mac to keep chats running.");
  } else {
    return null;
  }
  const notice = { kind, level, title, body };
  const lifts = canLift && !sameLimitInCloud(kind, detail, cloudPlan);
  if (lifts) notice.note = costNote({ cloudPlan, cloudEmpty, localCredits }, t);
  if (lifts) return { ...notice, action: "lift", actionLabel: t("Continue in the cloud") };
  if (kind === "disk") return { ...notice, action: "storage", actionLabel: t("Free up space") };
  return { ...notice, action: null, actionLabel: null };
}

/**
 * What to do when the Mac can't keep chats going: move them all to the cloud when they can continue there and the
 * balance is not known to be $0, otherwise tell the person if there is something for them to do.
 */
function leaveAction({ unfinished, canLift, cloudEmpty = false, macOnly, autoMove = true }) {
  if (!unfinished) return "none";
  if (macOnly) return "none";
  return autoMove && canLift && !cloudEmpty ? "move" : "tell";
}

const LEAVE_WHY = {
  sleep: "This Mac is going to sleep.",
  disk: "This Mac's disk is over 90% full.",
  memory: "This Mac is out of memory.",
  plan: "Your plan on this Mac hit its limit.",
};

/**
 * The one notification for a batch, or null when nothing needs saying. A move is always said, with why and what it
 * costs; `plan` names the connected plan that pays for every moved chat, when one does. When nothing moved, only the
 * cases the person can act on are said: a dying battery (plug in) and sleep with a $0 balance. A chat that did not
 * move for a full disk, short memory or a plan limit keeps running here, so its notice is the pressure's own.
 * `credit` says the cloud refused for money, the only case with an action ("credits"). `name` is the chat's title when
 * the notice is about one chat. `t` translates the words (English when omitted).
 */
function leaveNotice({ reason, moved = 0, left = 0, percent = null, credit = false, plan = null, name = null, t = english }) {
  const why = reason === "battery" ? t("This Mac's battery is at {percent}%.", { percent }) : LEAVE_WHY[reason] ? t(LEAVE_WHY[reason]) : null;
  const action = left && credit ? "credits" : null;
  const sentences = (...parts) => parts.filter(Boolean).join(" ");
  const chat = name ?? t("1 chat");
  if (moved) {
    const one = moved === 1;
    const going = plan
      ? (one ? t("It keeps going in the cloud on your {plan} plan.", { plan }) : t("They keep going in the cloud on your {plan} plan.", { plan }))
      : (one ? t("It keeps going in the cloud, using credits.") : t("They keep going in the cloud, using credits."));
    const stayed = left ? (credit ? t("{count} could not move because your cloud balance is $0 and stayed on this Mac.", { count: left }) : t("{count} could not move and stayed on this Mac.", { count: left })) : null;
    return {
      title: one ? t("Moved {name} to the cloud", { name: chat }) : t("Moved {count} chats to the cloud", { count: moved }),
      body: sentences(why, going, stayed),
      action,
      stop: one ? t("Stop it") : t("Stop them"),
    };
  }
  if (!left) return null;
  const one = left === 1;
  const noCredit = credit ? (one ? t("Your cloud balance is $0, so it can't continue in the cloud.") : t("Your cloud balance is $0, so they can't continue in the cloud.")) : null;
  if (reason === "battery") {
    return { title: one ? t("Plug in this Mac to keep {name} running", { name: chat }) : t("Plug in this Mac to keep {count} chats running", { count: left }), body: sentences(why, noCredit), action };
  }
  if (reason === "sleep" && credit) {
    return { title: one ? t("{name} pauses while this Mac sleeps", { name: chat }) : t("{count} chats pause while this Mac sleeps", { count: left }), body: noCredit, action };
  }
  return null;
}

/**
 * Holds the last level of each pressure and says when one is worth telling: it rose above ok, it changed, or the
 * same level has been quiet for six hours. Per chat for a plan limit, for the whole Mac otherwise.
 */
class PressureMonitor {
  constructor({ now = Date.now, quietMs = QUIET_MS } = {}) {
    this.now = now;
    this.quietMs = quietMs;
    this.last = new Map();
  }

  /** Records a reading; answers whether it should be told now. */
  observe(key, level) {
    const before = this.last.get(key);
    if (!LEVELS[level]) {
      if (before) this.last.delete(key);
      return false;
    }
    if (before && before.level === level && this.now() - before.at < this.quietMs) return false;
    if (before && LEVELS[before.level] > LEVELS[level] && this.now() - before.at < this.quietMs) {
      before.level = level;
      return false;
    }
    this.last.set(key, { level, at: this.now() });
    return true;
  }
}

/**
 * Moves one chat to the cloud without losing its turn: what would leave this Mac is measured (`measure`) before
 * its run stops (`stop`, true when one was running), and when the cloud then refuses or cannot be reached the run
 * picks up again here (`resume`). A move the platform is still setting up (`continue_pending`) is not resumed,
 * because it may yet go on in the cloud.
 */
async function moveOrResume({ measure, stop, lift, resume }) {
  const plan = await measure();
  const stopped = await stop();
  try {
    return await lift(plan);
  } catch (error) {
    if (stopped && error?.code !== "continue_pending") await resume();
    throw error;
  }
}

/**
 * Whether a chat needs this Mac, so no automatic move takes it to the cloud: an agent started it here, or it has used
 * this Mac's screen. The cloud cannot reach this Mac's apps. Only the person's own Continue in the cloud moves it.
 */
function staysOnThisMac(run) {
  return Boolean(run?.staysOnMac || run?.computerUse);
}

const WAITS_FOR_FIRST_TOOL_CALLS = new Set(["disk", "memory"]);

/**
 * The running chats an automatic move for `reason` may take: every one that does not stay on this Mac
 * (`staysOnThisMac`). For a full disk or short memory a chat is also left alone for its first two minutes, so its first
 * tool calls show which kind it is; a dying battery, sleep and a reached plan limit cannot wait. `runs` is
 * the [chatId, run] pairs of the active local runs.
 */
function movableAutomatically(runs, reason, now = Date.now()) {
  const settled = (run) => !WAITS_FOR_FIRST_TOOL_CALLS.has(reason) || now - (run.startedAt ?? now) >= AUTOMATIC_MOVE_GRACE_MS;
  return runs.filter(([, run]) => !staysOnThisMac(run) && settled(run)).map(([chatId]) => chatId);
}

module.exports = { STORAGE_SETTINGS, diskLevel, staysOnThisMac, movableAutomatically, memoryLevel, battery, planLevel, planOf, cloudPlanName, pressureNotice, leaveAction, leaveNotice, moveOrResume, PressureMonitor, QUIET_MS, TOLD_QUIET_MS, sameLimitInCloud };
