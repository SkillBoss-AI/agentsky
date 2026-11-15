import { t } from "./i18n.mjs";
const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/;

function closingRun(text, from, length) {
  let index = from;
  while (index < text.length) {
    if (text[index] !== "`") {
      index += 1;
      continue;
    }
    let run = 0;
    while (text[index + run] === "`") run += 1;
    if (run === length) return index;
    index += run;
  }
  return -1;
}

function mathIn(segment, add) {
  let out = "";
  let index = 0;
  const take = (open, close, display) => {
    const end = segment.indexOf(close, index + open.length);
    const body = end === -1 ? "" : segment.slice(index + open.length, end);
    if (end === -1 || !body.trim() || body.includes("`") || body.includes("\n\n")) return false;
    if (!display && (body !== body.trim() || /\d/.test(segment[end + close.length] ?? "") || body.includes("\n"))) return false;
    out += add(body.trim(), display);
    index = end + close.length;
    return true;
  };
  while (index < segment.length) {
    const char = segment[index];
    if (char === "`") {
      let run = 0;
      while (segment[index + run] === "`") run += 1;
      const close = closingRun(segment, index + run, run);
      const end = close === -1 ? index + run : close + run;
      out += segment.slice(index, end);
      index = end;
      continue;
    }
    if (char === "\\") {
      const next = segment[index + 1];
      if (next === "(" && take("\\(", "\\)", false)) continue;
      if (next === "[" && take("\\[", "\\]", true)) continue;
      out += segment.slice(index, index + 2);
      index += 2;
      continue;
    }
    if (char === "$") {
      if (segment[index + 1] === "$" ? take("$$", "$$", true) : take("$", "$", false)) continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

/**
 * Lifts the maths out of Markdown source: `$…$` and `\(…\)` inline, `$$…$$`
 * and `\[…\]` displayed. Each is replaced by a placeholder element naming its
 * place in `maths`; code fences and code spans are left as written, and a
 * dollar amount in a sentence is not maths.
 */
export function splitMath(source) {
  const text = String(source ?? "");
  const maths = [];
  if (!/[$]|\\[([]/.test(text)) return { text, maths };
  const add = (body, display) => {
    maths.push({ source: body, display });
    return `<span data-math="${maths.length - 1}"${display ? ' data-display="1"' : ""}></span>`;
  };
  const out = [];
  let buffer = [];
  let fenceChar = "";
  let fenceLength = 0;
  const flush = () => {
    if (buffer.length) out.push(mathIn(buffer.join("\n"), add));
    buffer = [];
  };
  for (const line of text.split("\n")) {
    const fence = FENCE.exec(line.endsWith("\r") ? line.slice(0, -1) : line);
    if (fence && fenceChar === "" && !(fence[1][0] === "`" && fence[2].includes("`"))) {
      flush();
      fenceChar = fence[1][0];
      fenceLength = fence[1].length;
      out.push(line);
      continue;
    }
    if (fence && fenceChar !== "" && fence[1][0] === fenceChar && fence[1].length >= fenceLength && fence[2] === "") {
      fenceChar = "";
      out.push(line);
      continue;
    }
    if (fenceChar === "") buffer.push(line);
    else out.push(line);
  }
  flush();
  return { text: out.join("\n"), maths };
}

const GITHUB_LINK = /^https:\/\/github\.com\/[^/]+\/[^/]+\/(pull|issues)\/(\d+)(?:[?#].*)?$/;

/** The chip a GitHub pull-request or issue link draws as: its canonical label, kept unless the author wrote words of their own. */
export function githubChip(href, written) {
  const match = GITHUB_LINK.exec(String(href ?? ""));
  if (!match) return null;
  const label = match[1] === "pull" ? `PR #${match[2]}` : `Issue #${match[2]}`;
  const text = String(written ?? "").trim();
  const generic = !text || text === href || text === `#${match[2]}` || text.toLowerCase() === label.toLowerCase();
  return { kind: match[1] === "pull" ? "pull" : "issue", label: generic ? label : text };
}

const PLAN_STATUS_WORDS = { pending: t("Pending"), in_progress: t("In progress"), completed: t("Completed"), cancelled: t("Canceled"), failed: "Failed", unknown: t("Status not reported") };

/** The steps of a plan a tool call recorded, or null when the call carries no list every entry of which can be read. */
export function planChecklist(args) {
  const list = Array.isArray(args?.todos) ? args.todos : Array.isArray(args?.plan) ? args.plan : null;
  if (!list) return null;
  const lines = list.flatMap((item) => {
    const text = typeof item === "string" ? item
      : item && typeof item === "object" ? ["content", "title", "task", "text", "description", "step"].map((key) => item[key]).find((value) => typeof value === "string" && value.trim()) ?? ""
      : "";
    if (!text.trim()) return [];
    const raw = item && typeof item === "object" ? item : {};
    const supplied = raw.status ?? (typeof raw.completed === "boolean" ? (raw.completed ? "completed" : "pending") : undefined);
    const status = supplied === "pending" || supplied === "in_progress" || supplied === "completed" ? supplied
      : supplied === "cancelled" || supplied === "canceled" ? "cancelled"
      : supplied === "failed" || supplied === "error" ? "failed" : "unknown";
    return [{ text: text.trim(), done: status === "completed", status, word: PLAN_STATUS_WORDS[status] }];
  });
  return lines.length === list.length ? lines : null;
}

const FINISHED = /^\[From the platform, not the person\] Your helper "([\s\S]*?)" \(\S+\) finished a turn\./;
const QUESTION = /^\[From your helper "([\s\S]*?)" \(\S+\), not the person\] It needs an answer from you before it can continue:\n\n([\s\S]*?)\n\nAnswer it with `actl hire (?:say|reply) /;
const REPLACED = /^\[From the platform, not the person\] Since your last turn, someone else working on this task saved their own version of what you wrote, without having seen yours:\n\n([\s\S]*?)\n\nTheir version is the current one/;
const OTHER = /^\[From the platform, not the person\] ([\s\S]+)$/;

/** How a notice the platform wrote into a conversation reads to the person, or null for anything a person wrote. */
export function platformNotice(text) {
  if (!text) return null;
  const finished = FINISHED.exec(text);
  if (finished) return `Helper "${finished[1]}" finished a turn`;
  const question = QUESTION.exec(text);
  if (question) return `Helper "${question[1]}" asked: ${question[2]}`;
  const replaced = REPLACED.exec(text);
  if (replaced) return `Told that someone else replaced what it wrote: ${replaced[1].split("\n").map((line) => line.replace(/^- /, "")).join(", ")}`;
  const other = OTHER.exec(text);
  return other ? other[1] : null;
}

const GOAL_STOPS = {
  max_iterations: t("reached its turn limit"),
  spend_budget: t("reached its spend limit"),
  token_budget: t("reached its usage limit"),
  time_budget: t("reached its time limit"),
  no_progress: t("stopped making changes"),
  failed: t("could not be judged against its criteria"),
  session_ended: t("lost the computer it ran on"),
  cleared: t("was cleared"),
};

/** The line a stopped goal leaves in the conversation. */
export function goalStopLine(stopReason) {
  return t("Goal stopped — it {reason}.", { reason: t(GOAL_STOPS[stopReason ?? ""] ?? t("stopped")) });
}

function span(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return t("{seconds}s", { seconds });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t("{minutes}m {seconds}s", { minutes, seconds: seconds % 60 });
  return t("{hours}h {minutes}m", { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

/**
 * "Goal achieved in …" per agent message: the last agent message of the turn
 * that answered the goal's own continuation. `entries` are the conversation's
 * items in order.
 */
export function goalAchievements(entries) {
  const labels = new Map();
  const definedAt = new Map();
  const answering = new Set();
  const goalTurn = new Map();
  for (const entry of entries) {
    if (entry.kind === "user") {
      answering.clear();
      continue;
    }
    if (entry.kind === "agent") {
      for (const goalId of answering) goalTurn.set(goalId, entry.key);
      continue;
    }
    if (entry.kind !== "goal") continue;
    const goalId = entry.goalId ?? entry.key;
    if (entry.event === "defined" && !definedAt.has(goalId)) definedAt.set(goalId, entry.at);
    if (entry.event === "iteration") {
      answering.add(goalId);
      goalTurn.delete(goalId);
    }
    if (entry.event === "status" && entry.status === "completed") {
      const turn = goalTurn.get(goalId);
      if (!turn) continue;
      const from = Date.parse(definedAt.get(goalId) ?? "");
      const to = Date.parse(entry.at ?? "");
      labels.set(turn, Number.isFinite(from) && Number.isFinite(to) && to >= from ? t("Goal achieved in {time}", { time: span(to - from) }) : t("Goal achieved"));
    }
  }
  return labels;
}

const BEARER_HEADER = { header: "Authorization", valueTemplate: "Bearer {secret}" };
const END = "(?![A-Za-z0-9_-])";
const TOKEN_FORMATS = [
  { kind: "Anthropic API key", name: "ANTHROPIC_API_KEY", host: "api.anthropic.com", injection: { header: "x-api-key", valueTemplate: "{secret}" }, pattern: new RegExp(`\\bsk-ant-[A-Za-z0-9_-]{20,}${END}`) },
  { kind: "OpenRouter API key", name: "OPENROUTER_API_KEY", host: "openrouter.ai", injection: BEARER_HEADER, pattern: new RegExp(`\\bsk-or-v1-[A-Za-z0-9_-]{20,}${END}`) },
  { kind: "OpenAI API key", name: "OPENAI_API_KEY", host: "api.openai.com", injection: BEARER_HEADER, pattern: new RegExp(`\\bsk-(?:proj|svcacct)-[A-Za-z0-9_-]{20,}${END}`) },
  { kind: "API key", name: "API_KEY", host: null, injection: BEARER_HEADER, pattern: new RegExp(`\\bsk-(?!ant-|or-v1-|proj-|svcacct-)[A-Za-z0-9_-]{20,}${END}`) },
  { kind: "GitHub token", name: "GITHUB_TOKEN", host: "api.github.com", injection: BEARER_HEADER, pattern: new RegExp(`\\b(?:gh[opsur]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})${END}`), hostAmbiguous: true },
  { kind: "GitLab token", name: "GITLAB_TOKEN", host: "gitlab.com", injection: { header: "PRIVATE-TOKEN", valueTemplate: "{secret}" }, pattern: new RegExp(`\\bglpat-[A-Za-z0-9_-]{20,}${END}`), hostAmbiguous: true },
  { kind: "Slack token", name: "SLACK_TOKEN", host: "slack.com", injection: BEARER_HEADER, pattern: new RegExp(`\\bxox[abeprs]-[A-Za-z0-9-]{10,}${END}`) },
  { kind: "Stripe key", name: "STRIPE_SECRET_KEY", host: "api.stripe.com", injection: BEARER_HEADER, pattern: new RegExp(`\\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}${END}`) },
  { kind: "AWS access key", name: "AWS_ACCESS_KEY_ID", host: null, injection: null, pattern: new RegExp(`\\b(?:AKIA|ASIA)[0-9A-Z]{16}${END}`) },
  { kind: "Google API key", name: "GOOGLE_API_KEY", host: null, injection: null, pattern: new RegExp(`\\bAIza[0-9A-Za-z_-]{35}${END}`) },
  { kind: "private key", name: "PRIVATE_KEY", host: null, injection: null, pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/ },
];
const BEARER = /\bBearer\s+([A-Za-z0-9._~+/=-]{20,})(?![A-Za-z0-9._~+/=-])/i;
const LABELED = /\b(password|passwd|pwd|passphrase|secret|token|api[_ -]?key|access[_ -]?key|client[_ -]?secret)\b\s*[:=]\s*["']?([^\s"']{6,})/i;
const LABELED_CREDENTIALS = {
  password: { name: "PASSWORD", injection: null },
  passwd: { name: "PASSWORD", injection: null },
  pwd: { name: "PASSWORD", injection: null },
  passphrase: { name: "PASSPHRASE", injection: null },
  secret: { name: "SECRET", injection: null },
  clientsecret: { name: "CLIENT_SECRET", injection: null },
  token: { name: "TOKEN", injection: BEARER_HEADER },
  apikey: { name: "API_KEY", injection: BEARER_HEADER },
  accesskey: { name: "ACCESS_KEY", injection: BEARER_HEADER },
};

function looksLikeCredential(value) {
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((kind) => kind.test(value)).length;
  return value.length >= 16 || (value.length >= 8 && classes >= 2);
}

/** The services whose credential header and host are known, for a credential whose format names neither. */
export const secretServices = TOKEN_FORMATS.filter((format) => format.host && format.injection).map(({ kind, name, host, injection }) => ({ label: kind, name, host, injection }));

/**
 * The first credential in pasted text, reading left to right, or null when it
 * carries none: well-known token formats wherever they sit, and a generic
 * `label: value` pair only when the value has the shape of a credential. The
 * rules are the web composer's, restated here because this app ships alone.
 */
export function detectPastedSecret(text) {
  const known = [];
  for (const format of TOKEN_FORMATS) {
    const match = format.pattern.exec(text);
    if (match) known.push({ index: match.index, end: match.index + match[0].length, hint: { value: match[0], kind: format.kind, suggestedName: format.name, suggestedHost: format.host, injection: format.injection, hostAmbiguous: format.hostAmbiguous === true } });
  }
  const generic = [];
  const bearer = BEARER.exec(text);
  if (bearer) generic.push({ index: bearer.index, end: bearer.index + bearer[0].length, hint: { value: bearer[1], kind: "bearer token", suggestedName: "BEARER_TOKEN", suggestedHost: null, injection: BEARER_HEADER, hostAmbiguous: false } });
  const labeled = LABELED.exec(text);
  if (labeled && looksLikeCredential(labeled[2])) {
    const named = LABELED_CREDENTIALS[labeled[1].toLowerCase().replace(/[_ -]/g, "")] ?? { name: "SECRET", injection: null };
    generic.push({ index: labeled.index, end: labeled.index + labeled[0].length, hint: { value: labeled[2], kind: labeled[1].toLowerCase(), suggestedName: named.name, suggestedHost: null, injection: named.injection, hostAmbiguous: false } });
  }
  const wrapsKnown = (candidate) => known.some((token) => token.index >= candidate.index && token.end <= candidate.end);
  let best = null;
  for (const candidate of [...known, ...generic.filter((entry) => !wrapsKnown(entry))]) {
    if (best === null || candidate.index < best.index) best = candidate;
  }
  return best === null ? null : best.hint;
}

/** Every credential in pasted text, and the text with them taken out. */
export function takePastedSecrets(pasted) {
  let text = String(pasted ?? "");
  const hints = [];
  for (let hint = detectPastedSecret(text); hint; hint = detectPastedSecret(text)) {
    hints.push(hint);
    text = text.split(hint.value).join("");
  }
  return { text, hints };
}

/** How a stored credential is referred to in a message: by name and host, never by value. */
export function vaultReference({ name, host }) {
  return `[vault secret ${name} for ${host}]`;
}

const OUT_OF_CREDITS = new Set(["NO_CREDITS", "insufficient_credits", "payment_setup_required"]);

/** Whether a refusal means the account has no credit left. */
export function isOutOfCredits(code) {
  return typeof code === "string" && OUT_OF_CREDITS.has(code);
}

/** What runs without credit, said wherever the app asks for credit. */
export const LOCAL_FREE = "Claude Code and Codex run on this Mac with your own plan.";

/** The out-of-credits notice's words and actions, as the web's notice chooses them from the balance. */
export function creditNotice({ balanceUsd = 0 } = {}, { draft = false, refused = false } = {}) {
  if (balanceUsd > 0 && !refused) return draft ? null : { state: "recovered", title: t("Credits added — ready when you are"), text: t("Resend when you're ready. Nothing starts automatically."), actions: ["resend"] };
  return { state: "credits", title: t("Cloud agents need credit"), text: `Add credit to keep running in the cloud. ${LOCAL_FREE}`, actions: ["buy"] };
}
