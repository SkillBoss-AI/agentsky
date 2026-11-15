/**
 * Built-in tool renderers — 10 categories, 31 locale keys.
 *
 * Every category renders three states: start, success end, and failure end.
 * A failure never reuses the success wording with an error tone attached —
 * it resolves its own `.end.error` key (review rule D2), and the
 * "every category renders a real failure state" test asserts that for all
 * canonical names mechanically.
 *
 * Each renderer is registered by its canonical tool name (from
 * CANONICAL_TOOL_ALIASES in canonical-tools.ts). The registry normalises
 * incoming event tool names via toCanonical() before lookup, so every
 * alias for a canonical name resolves to the same renderer without this
 * file listing aliases.
 *
 * Tool categories (canonical name → locale key prefix):
 *   1. read      → activity.read.*
 *   2. write     → activity.write.*
 *   3. edit      → activity.edit.*
 *   4. search    → activity.search.*
 *   5. web_search → activity.web_search.*
 *   6. web_fetch  → activity.web_fetch.*
 *   7. terminal  → activity.run.*  (actl capability calls: activity.run.capability.*)
 *   8. delegate  → activity.delegate.*
 *   9. skill     → activity.skill.*
 *  10. todo      → activity.todo.*
 *   ∞. __generic__ — fallback for all unmapped tools
 *
 * Import this file for its side effects to seed the registry.
 */

import { CAPABILITY_META } from "@agent/spec";
import type { ActivityEvent, ActivityLine } from "./core";
import { registerActivity } from "./registry";

// ── Helpers ────────────────────────────────────────────────────────────────

/** Produce a display-friendly name for an unknown tool. */
function displayToolName(tool: string): string {
  return (
    tool
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim() || "tool"
  );
}

/** Clamp a string to maxLen characters, appending "…" if truncated. */
export function clamp(s: string, maxLen: number): string {
  return s.length > maxLen ? `${s.slice(0, maxLen)}…` : s;
}

/** Pick the last path segment as a short filename. Falls back to full path. */
export function fileBasename(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || path;
}

/**
 * Pick the first truthy string value from args by candidate keys.
 * Exported for use in adapters.
 */
export function pickString(
  args: Record<string, unknown>,
  keys: readonly string[],
): string {
  for (const k of keys) {
    const v = args[k];
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
  }
  return "";
}

// ── Phase helpers ──────────────────────────────────────────────────────────

function isEnd(event: ActivityEvent): boolean {
  return event.phase === "end";
}

function failed(event: ActivityEvent): boolean {
  return isEnd(event) && event.ok === false;
}

function tone(event: ActivityEvent): ActivityLine["tone"] {
  return failed(event) ? "error" : "default";
}

/**
 * Locale key for a three-state renderer: `<base>.start` while running,
 * `<base>.end.error` when the call failed, `<base>.end` when it succeeded.
 *
 * Failure wording is never the success string with an error tone bolted on —
 * every category carries its own `.end.error` message in the locale bundles.
 */
function phaseKey(event: ActivityEvent, base: string): string {
  if (!isEnd(event)) return `${base}.start`;
  return failed(event) ? `${base}.end.error` : `${base}.end`;
}

// ── actl capability parser ─────────────────────────────────────────────────

type ActlCapabilityMatch = {
  /** Human-readable label from CAPABILITY_META (e.g. "Generate image"). */
  label: string;
  /** Human-readable vendor label from CAPABILITY_META (e.g. "gptimage"). */
  vendor: string;
  /** Output basename when --out was supplied (e.g. "hero.png"). */
  out?: string;
};

/**
 * Try to parse a terminal command as an `actl capability` invocation.
 *
 * Matches `actl capability <fn> [field=value ...] [--vendor <v>] [--out <f>]`
 * and the `cap` alias. Derives the display label from CAPABILITY_META so no
 * second capability list is maintained here.
 *
 * Returns null for non-actl commands or unrecognised function names; the
 * terminal renderer falls back to the generic run display for those.
 */
function parseActlCapability(command: string): ActlCapabilityMatch | null {
  const m = /^actl\s+(?:capability|cap)\s+(\S+)(.*)?$/i.exec(command.trim());
  if (!m) return null;

  const functionName = m[1] ?? "";
  const rest = m[2] ?? "";

  const vendorMatch = /--vendor\s+(\S+)/.exec(rest);
  const outMatch = /--out\s+(\S+)/.exec(rest);
  const vendorId = vendorMatch?.[1] ?? "";
  const outPath = outMatch?.[1];

  // Derive label and vendor from CAPABILITY_META — never hand-write a second list.
  const entries = Object.entries(CAPABILITY_META).filter(([, entry]) => entry.functionName === functionName);
  const matched = (vendorId
    ? entries.find(([id]) => id.startsWith(`${vendorId}.`)) ?? entries.find(([, entry]) => entry.vendorId === vendorId)
    : entries[0])?.[1];

  if (!matched) return null;

  return {
    label: matched.label,
    vendor: matched.vendorLabel,
    out: outPath != null ? fileBasename(outPath) : undefined,
  };
}

// ── Tool renderers (registered by canonical name) ──────────────────────────

// 1. read
registerActivity("read", (event): ActivityLine => {
  if (!isEnd(event)) {
    return {
      key: "activity.read.start",
      params: { target: clamp(event.target ?? "", 60) },
    };
  }
  if (failed(event)) {
    return {
      key: "activity.read.end.error",
      tone: "error",
      params: { target: clamp(event.target ?? "", 60) },
    };
  }
  if (event.sizeKB != null) {
    return {
      key: "activity.read.end.sized",
      params: {
        target: clamp(event.target ?? "", 60),
        sizeKB: event.sizeKB,
      },
    };
  }
  return {
    key: "activity.read.end",
    params: { target: clamp(event.target ?? "", 60) },
  };
});

// 2. write
registerActivity("write", (event): ActivityLine => ({
  key: phaseKey(event, "activity.write"),
  params: { target: clamp(event.target ?? "", 60) },
  tone: tone(event),
}));

// 3. edit
registerActivity("edit", (event): ActivityLine => ({
  key: phaseKey(event, "activity.edit"),
  params: { target: clamp(event.target ?? "", 60) },
  tone: tone(event),
}));

// 4. search (local file search — Grep, Glob, find)
registerActivity("search", (event): ActivityLine => {
  if (!isEnd(event)) {
    return {
      key: "activity.search.start",
      params: { target: clamp(event.target ?? "", 40) },
    };
  }
  // A failed search reports failure, never a result count: with ok=false the
  // count is meaningless, and "no results" would read as a successful search.
  if (failed(event)) {
    return { key: "activity.search.end.error", tone: "error" };
  }
  if (event.count != null && event.count === 0) {
    return { key: "activity.search.end.empty" };
  }
  return {
    key: "activity.search.end",
    params: { count: event.count ?? 0 },
  };
});

// 5. web_search
registerActivity("web_search", (event): ActivityLine => {
  if (!isEnd(event)) {
    return {
      key: "activity.web_search.start",
      params: { target: clamp(event.target ?? "", 50) },
    };
  }
  if (failed(event)) {
    return { key: "activity.web_search.end.error", tone: "error" };
  }
  return {
    key: "activity.web_search.end",
    params: { count: event.count ?? 0 },
  };
});

// 6. web_fetch
registerActivity("web_fetch", (event): ActivityLine => ({
  key: phaseKey(event, "activity.web_fetch"),
  params: { target: clamp(event.target ?? "", 60) },
  tone: tone(event),
}));

// 7. terminal (Bash, shell, exec_command, …)
//
// When the command matches an `actl capability <fn>` invocation, the renderer
// substitutes a semantic activity line derived from CAPABILITY_META so the
// user sees e.g. "Search web · TinyFish" instead of a raw command snippet.
// Non-actl commands and unrecognised actl variants fall through to the
// standard run display.
registerActivity("terminal", (event): ActivityLine => {
  const cap = event.target != null ? parseActlCapability(event.target) : null;
  if (cap !== null) {
    if (!isEnd(event)) {
      return {
        key: "activity.run.capability.start",
        params: { label: cap.label, vendor: cap.vendor },
      };
    }
    if (failed(event)) {
      return {
        key: "activity.run.capability.end.error",
        tone: "error",
        params: { label: cap.label, vendor: cap.vendor },
      };
    }
    if (cap.out != null) {
      return {
        key: "activity.run.capability.end.out",
        params: { label: cap.label, vendor: cap.vendor, out: cap.out },
      };
    }
    return {
      key: "activity.run.capability.end",
      params: { label: cap.label, vendor: cap.vendor },
    };
  }

  if (!isEnd(event)) {
    return {
      key: "activity.run.start",
      params: { target: clamp(event.target ?? "", 60) },
    };
  }
  const target = clamp(event.target ?? "", 60);
  if (!target) {
    // A terminal call with no command line (kimi_code's ACP translator posts
    // empty args — see the real-kimi-code fixture) still resolves its own
    // family wording. The generic fallback here would put the harness's raw
    // tool identifier ("Bash done") into the sentence, which the rendering
    // contract forbids for known tools.
    return {
      key: phaseKey(event, "activity.run.plain"),
      tone: tone(event),
    };
  }
  return {
    key: phaseKey(event, "activity.run"),
    params: { target },
    tone: tone(event),
  };
});

// 8. delegate (Agent, sub-agent)
registerActivity("delegate", (event): ActivityLine => ({
  key: phaseKey(event, "activity.delegate"),
  params: { target: clamp(event.target ?? "", 50) },
  tone: tone(event),
}));

// 9. skill
registerActivity("skill", (event): ActivityLine => ({
  key: phaseKey(event, "activity.skill"),
  params: { target: clamp(event.target ?? "", 50) },
  tone: tone(event),
}));

// 10. todo / plan
registerActivity("todo", (event): ActivityLine => ({
  key: phaseKey(event, "activity.todo"),
  tone: tone(event),
}));

// ∞. Generic fallback — registered as a sentinel; looked up by registry.ts
//    when no specific renderer matches. Always includes the tool name so users
//    see a fact even when template coverage lags a new tool.
registerActivity("__generic__", (event): ActivityLine => ({
  key: phaseKey(event, "activity.generic"),
  params: { tool: displayToolName(event.tool) },
  tone: tone(event),
}));
