import { t } from "./i18n.mjs";
const CANCELLED_STATUS = /^(?:cancell?ed|interrupted|skipped|aborted)$/i;
const FAILED_STATUS = /^(?:error|failed|failure)$/i;
const CANCELLED_TEXT = /^\s*\[(?:tool execution cancell?ed|command interrupted|interrupted)\b|\bskipped due to user interrupt|\binterrupted by (?:the )?user\b/i;

const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});

function declared(value) {
  if (value === null || value === undefined || value === false) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

function textOf(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((part) => (typeof part === "string" ? part : typeof record(part).text === "string" ? part.text : "")).filter(Boolean).join("\n");
  if (!value || typeof value !== "object") return "";
  const fields = record(value);
  for (const key of ["output", "stdout", "content", "text", "message", "error"]) {
    const found = textOf(fields[key]);
    if (found.trim()) return found;
  }
  return "";
}

function payloadOf(result) {
  const fields = record(result);
  const keys = Object.keys(fields);
  const inner = typeof result === "string" ? result : keys.length === 1 && typeof fields[keys[0]] === "string" ? fields[keys[0]] : null;
  if (inner !== null && /^\s*\{/.test(inner)) {
    try {
      const parsed = JSON.parse(inner);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return result;
}

function errorLine(value) {
  let message = (typeof value === "string" ? value : textOf(value) || JSON.stringify(value)).trim().replace(/^\s*(?:error|failed|failure)\s*:\s*/i, "");
  try { message = textOf(record(JSON.parse(message)).error) || textOf(JSON.parse(message)) || message; } catch {}
  const lines = message.split("\n").map((line) => line.trim()).filter(Boolean);
  const summary = lines[0]?.startsWith("Traceback (most recent call last):") ? lines.at(-1) : lines[0];
  const reason = summary?.replace(/^(?:error|failed|failure)\s*:\s*/i, "").trim();
  return reason ? `Error: ${reason.length > 200 ? `${reason.slice(0, 199)}…` : reason}` : "Error";
}

/**
 * How a finished tool call ended, read the way the web reads it: "error" when
 * the call reports an error status or its result declares an `error` or an
 * error/failed `status` (agents such as Hermes report a failed tool as a
 * completed call whose output is `{"error": …}`); "cancelled" when the person
 * stopped it or the agent skipped it on an interrupt; else "ok". `line` is the
 * short wording to show beside it.
 */
export function toolOutcome(part) {
  const result = part?.result ?? null;
  const payload = payloadOf(result);
  const fields = record(payload);
  const text = textOf(payload) || (typeof result === "string" ? result : "");
  const status = typeof fields.status === "string" ? fields.status : "";
  const head = text.trim();
  const saysCancelled = CANCELLED_TEXT.test(head.slice(0, 300)) && (head.startsWith("[") || head.length <= 300);
  if (CANCELLED_STATUS.test(status) || saysCancelled || (part?.status === "error" && fields.exit_code === 130)) {
    return { outcome: "cancelled", line: t("Cancelled") };
  }
  if (part?.status === "error") return { outcome: "error", line: errorLine(declared(fields.error) ? fields.error : payload ?? "") };
  if (FAILED_STATUS.test(status) || declared(fields.error)) return { outcome: "error", line: errorLine(declared(fields.error) ? fields.error : payload) };
  const name = String(part?.tool_name ?? "").toLowerCase();
  if ((name === "web_search" || name === "delegate") && /^error:/i.test(text.trimStart())) return { outcome: "error", line: errorLine(text) };
  return { outcome: "ok", line: "" };
}
