import { CANONICAL_TOOL_ALIASES } from "./canonical-tools";

type TraceWordingInput = {
  name: string;
  rawName?: string;
};

/** Preserve harness-specific wording within canonical tool families. */
export function traceWordingFamily(call: TraceWordingInput): string {
  const name = (call.name ?? "").toLowerCase();
  if (name !== "search") return name;
  const raw = (call.rawName ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (raw === "glob") return "glob";
  if (raw === "grep" || raw === "search_file_content") return "grep";
  return "search";
}

const FOLD_PHRASE: Record<string, string> = {
  read: "read files",
  edit: "edited files",
  notebookedit: "edited files",
  write: "wrote files",
  terminal: "ran shell commands",
  bashoutput: "ran shell commands",
  killshell: "ran shell commands",
  glob: "read files",
  grep: "read files",
  search: "searched",
  web_search: "searched the web",
  web_fetch: "fetched pages",
  todo: "updated the plan",
  askuserquestion: "asked a question",
  exitplanmode: "presented a plan",
  skill: "ran a skill",
  delegate: "ran an agent",
};

/** Whether a tool has a known folded-summary phrase. */
export function hasTraceSummaryPhrase(name: string): boolean {
  return Object.hasOwn(FOLD_PHRASE, name.toLowerCase());
}

const SUMMARY_ORDER: Readonly<Record<string, number>> = {
  edit: 0,
  notebookedit: 0,
  write: 0,
  read: 1,
  glob: 1,
  grep: 1,
  search: 1,
  terminal: 2,
  bashoutput: 2,
  killshell: 2,
  web_search: 3,
};

/** Retain all safe phrases, ordering corresponding categories as Codex does. */
export function traceTurnSummary(calls: readonly TraceWordingInput[], running = false): string {
  if (calls.length > 0 && calls.every(call => call.name === "terminal")) {
    return `${running ? "Running" : "Ran"} ${calls.length} command${calls.length === 1 ? "" : "s"}`;
  }
  if (running) return calls.length === 0 ? "" : `Running ${calls.length} tool call${calls.length === 1 ? "" : "s"}`;
  const parts = new Map<string, number>();
  for (const call of calls) {
    const wordingFamily = traceWordingFamily(call);
    const rawName = (call.rawName ?? "")
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_");
    const family =
      wordingFamily === "search" && rawName !== "search"
        && CANONICAL_TOOL_ALIASES.search.includes(rawName)
        ? "read"
        : wordingFamily;
    const browser = /^browser[_-]/i.test(call.name);
    const phrase = browser
      ? "used the browser"
      : Object.hasOwn(FOLD_PHRASE, family)
        ? FOLD_PHRASE[family]
        : "used other tools";
    if (!parts.has(phrase)) {
      parts.set(
        phrase,
        Object.hasOwn(SUMMARY_ORDER, family) ? SUMMARY_ORDER[family] : 4,
      );
    }
  }
  const joined = [...parts]
    .sort((a, b) => a[1] - b[1])
    .map(([phrase]) => phrase)
    .join(", ");
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}
