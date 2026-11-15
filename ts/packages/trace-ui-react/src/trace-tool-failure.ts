import { firstString } from "./trace-tool-object";
import { payloadText, asRecord, errorLineText } from "./trace-failure-text";
import { type ToolRenderCall } from "./tool-render-call";

function isDeclaredError(value: unknown): boolean {
  if (value === null || value === undefined || value === false) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value as object).length > 0;
  return true;
}

export function declaredFailureReason(value: unknown): string {
  const declared = asRecord(value).error;
  return isDeclaredError(declared) ? declaredErrorText(declared) : "";
}

function declaredErrorText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  const text = payloadText(value).trim();
  if (text) return text;
  return firstString(asRecord(value), ["code", "name", "type", "reason", "status"]);
}

const CANCELLED_STATUS = /^(?:cancell?ed|interrupted|skipped|aborted)$/i;
const CANCELLED_TEXT = /^\s*\[(?:tool execution cancell?ed|command interrupted|interrupted)\b|\bskipped due to user interrupt|\binterrupted by (?:the )?user\b/i;

function structuredPayload(value: unknown): unknown {
  const fields = asRecord(value);
  const keys = Object.keys(fields);
  const inner = typeof value === "string" ? value : keys.length === 1 && typeof fields[keys[0]!] === "string" ? fields[keys[0]!] as string : null;
  if (inner === null || !/^\s*\{/.test(inner)) return value;
  try {
    const parsed: unknown = JSON.parse(inner);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : value;
  } catch {
    return value;
  }
}

function wasCancelled(call: Pick<ToolRenderCall, "status" | "output" | "error">): boolean {
  if (call.status !== "error" && call.status !== "complete") return false;
  const payload = structuredPayload(call.status === "error" ? call.error ?? call.output : call.output);
  const fields = asRecord(payload);
  if (typeof fields.status === "string" && CANCELLED_STATUS.test(fields.status)) return true;
  if (call.status === "error" && fields.exit_code === 130) return true;
  const head = (payloadText(payload) || (typeof payload === "string" ? payload : "")).trim();
  return CANCELLED_TEXT.test(head.slice(0, 300)) && (head.startsWith("[") || head.length <= 300);
}

/**
 * How a finished tool call went wrong, or null when it did not. A call stopped
 * by the person or by a new message is `cancelled`: it did not fail, and a run
 * holding one does not read as failed.
 */
export function traceFailure(
  call: Pick<ToolRenderCall, "name" | "status" | "input" | "output" | "error">,
): { line: string; cancelled?: true } | null {
  if (wasCancelled(call)) return { line: "Cancelled", cancelled: true };
  if (call.status === "error") {
    const text =
      declaredFailureReason(call.error) ||
      declaredFailureReason(call.output) ||
      (isDeclaredError(call.error) ? declaredErrorText(call.error) : "") ||
      payloadText(call.output);
    return { line: errorLineText(text) };
  }
  if (call.status !== "complete") return null;

  const out = asRecord(call.output);
  if (call.name.toLowerCase() === "terminal") {
    const numericExit = out.exit_code ?? out.exitCode;
    const marker = /(?:^|\n)\[exit code: (-?\d+)\]\s*$/.exec(payloadText(call.output));
    const exit = typeof numericExit === "number" ? numericExit : marker ? Number(marker[1]) : 0;
    if (Number.isInteger(exit) && exit !== 0) {
      return { line: `Error: Command exited with code ${exit}` };
    }
  }
  const statusFailure = typeof out.status === "string" && /^(error|failed)$/i.test(out.status);
  const errorDeclared = isDeclaredError(out.error);
  if (statusFailure || errorDeclared) {
    const message = errorDeclared ? declaredErrorText(out.error) : payloadText(call.output);
    return { line: errorLineText(message) };
  }

  const name = call.name.toLowerCase();
  if (name === "web_search" || name === "delegate") {
    const text = payloadText(call.output);
    if (/^error:/i.test(text.trimStart())) {
      return { line: errorLineText(text) };
    }
  }
  return null;
}
