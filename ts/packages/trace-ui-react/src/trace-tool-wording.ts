import { hasTraceSummaryPhrase, traceWordingFamily } from "./activity-lines/index";
import { inflectDescription } from "./activity-lines/work-summary";
import { traceObject } from "./trace-tool-object";
import { redactCommandSecrets, stripHeredocBody } from "./tool-summary-helpers";
import { NO_RESULT_RECORDED, planUpdateLabel } from "./tool-render-state";
import { type ToolRenderCall } from "./tool-render-call";
import { reachToolSentence, readableToolName } from "./reach-tool-wording";

const BROWSER_NAME = /^browser[_-]/i;
type TraceWordingInput = Pick<ToolRenderCall, "name"> & { rawName?: string };

/** A tool step's sentence as a template and the values that fill it, so a surface can translate the template. */
export type TracePhrase = { text: string; values?: Record<string, string> };

/** Fills a phrase's `{name}` placeholders with its values. */
export function fillTracePhrase(phrase: TracePhrase): string {
  return Object.entries(phrase.values ?? {}).reduce((line, [key, value]) => line.replace(`{${key}}`, value), phrase.text);
}

/** A step inside a run's one-line summary: a command reads as what the agent said it was for, in the tense of its state; anything else as `traceActionSentence`. */
export function traceWorkStepSentence(
  call: Parameters<typeof traceActionSentence>[0],
  diff?: Parameters<typeof traceActionSentence>[1],
): string {
  return fillTracePhrase(traceWorkStepPhrase(call, diff));
}

/** `traceWorkStepSentence` as a template and its values. */
export function traceWorkStepPhrase(
  call: Parameters<typeof traceActionSentence>[0],
  diff?: Parameters<typeof traceActionSentence>[1],
): TracePhrase {
  const description = traceWordingFamily(call) === "terminal" && typeof call.input?.description === "string" ? call.input.description.trim() : "";
  if (!description) return traceActionPhrase(call, diff);
  return { text: inflectDescription(description, call.status === "streaming" || call.status === "executing" ? "ongoing" : "past") };
}

type TraceActionCall = TraceWordingInput & Pick<ToolRenderCall, "input"> & Partial<Pick<ToolRenderCall, "status" | "failure">>;

export function traceActionSentence(call: TraceActionCall, diff?: { added: number; removed: number }): string {
  return fillTracePhrase(traceActionPhrase(call, diff));
}

const quotedQuery = (object: string): TracePhrase => {
  const quoted = /^"(.*)"$/s.exec(object);
  return quoted ? words('Searched the web for "{query}"', { query: quoted[1] }) : words("Searched the web for {query}", { query: object });
};

const words = (text: string, values?: Record<string, string>): TracePhrase => (values ? { text, values } : { text });

/** What a tool step did, as one English template and its values: the step row's title in every transcript. */
export function traceActionPhrase(call: TraceActionCall, diff?: { added: number; removed: number }): TracePhrase {
  if (traceWordingFamily(call) === "todo") {
    const plan = planUpdateLabel(call);
    return words(plan ?? "Updated the plan");
  }
  if (call.status === "settled") {
    const name = humanToolWords(call.rawName?.trim() || call.name) ?? "Tool call";
    return { text: `${name} · ${NO_RESULT_RECORDED}` };
  }
  const object = traceObject(call.name, call.input ?? {});
  const basename = object.split("/").pop() || object;
  const reach = reachToolSentence(call.rawName?.trim() || call.name, call.input);
  if (reach) return { text: reach.text, ...(reach.values ? { values: { ...reach.values } } : {}) };
  if (BROWSER_NAME.test(call.name)) return words("Used the browser");
  if (/^browser$/i.test(call.name)) {
    const url = typeof call.input?.url === "string" ? call.input.url.trim() : "";
    return url ? words("Opened {place}", { place: clampTitleObject(url.replace(/^https?:\/\//, "").replace(/\/$/, "")) }) : words("Used the browser");
  }
  switch (traceWordingFamily(call)) {
    case "delegate":
      return words("Ran an agent");
    case "edit":
      if (diff) return words("Edited {file} +{added} -{removed}", { file: basename || "a file", added: String(diff.added), removed: String(diff.removed) });
      return basename ? words("Edited {file}", { file: basename }) : words("Edited a file");
    case "write":
      return basename ? words("Wrote {file}", { file: basename }) : words("Wrote a file");
    case "read":
      return basename ? words("Read {file}", { file: basename }) : words("Read a file");
    case "notebookedit":
      return words("Edited a notebook cell");
    case "terminal": {
      const command = clampTitleObject(stripHeredocBody(object));
      return command ? words("Ran {what}", { what: command }) : words("Ran a command");
    }
    case "glob":
      return object ? words("Found files matching {pattern}", { pattern: object }) : words("Found files");
    case "grep":
      return object ? words("Searched code for {pattern}", { pattern: object }) : words("Searched code");
    case "web_search":
      return object ? quotedQuery(object) : words("Searched the web");
    case "search":
      return object ? words("Searched for {pattern}", { pattern: object }) : words("Searched");
    case "web_fetch":
      return object ? words("Fetched {url}", { url: object.replace(/^https?:\/\//, "") }) : words("Fetched a URL");
    case "skill":
      return object ? words("Ran {what}", { what: object }) : words("Ran a skill");
    case "askuserquestion":
      return words("Asked you a question");
    case "exitplanmode":
      return words("Presented a plan");
    case "bashoutput":
      return words("Read command output");
    case "killshell":
      return words("Stopped the command");
    default: {
      const tool = humanToolWords(call.rawName?.trim() || call.name);
      if (!tool) return words("Ran a tool");
      const clamped = clampTitleObject(object);
      return clamped ? words("Ran {what}", { what: `${tool} ${clamped}` }) : words("Ran {what}", { what: tool });
    }
  }
}

/** One title is one line. Anything past the measure is elided rather than
 *  handed to the row to truncate, so the sentence a reader compares against
 *  its neighbours is the same length whatever the viewport. */
function clampTitleObject(object: string): string {
  return object.length > 80 ? `${object.slice(0, 79)}…` : object;
}

function humanToolWords(name: string): string | null {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  const label = (mcp ? mcp[2] : name).trim();
  if (redactCommandSecrets(label) !== label) return null;
  if (!/^[A-Za-z][A-Za-z0-9 ._-]{0,39}$/.test(label)) return null;
  const words = label.split(/[_-]+/).filter(Boolean).join(" ").trim();
  return words || null;
}

export function traceToolIdentity(call: TraceWordingInput): string | null {
  if (BROWSER_NAME.test(call.name)) return null;
  if (hasTraceSummaryPhrase(call.name)) return null;
  const raw = (call.rawName ?? "").trim() || call.name.trim();
  if (!raw) return null;
  return redactCommandSecrets(readableToolName(raw));
}
