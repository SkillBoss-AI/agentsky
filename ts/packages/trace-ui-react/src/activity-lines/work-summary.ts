const IRREGULAR: Readonly<Record<string, readonly [string, string]>> = {
  begin: ["began", "beginning"], bring: ["brought", "bringing"], build: ["built", "building"], commit: ["committed", "committing"], cut: ["cut", "cutting"],
  draw: ["drew", "drawing"], drop: ["dropped", "dropping"], find: ["found", "finding"], get: ["got", "getting"], give: ["gave", "giving"], go: ["went", "going"],
  grep: ["grepped", "grepping"], hold: ["held", "holding"], keep: ["kept", "keeping"], leave: ["left", "leaving"], make: ["made", "making"],
  pin: ["pinned", "pinning"], plan: ["planned", "planning"], put: ["put", "putting"], read: ["read", "reading"], rebuild: ["rebuilt", "rebuilding"],
  reread: ["reread", "rereading"], rerun: ["reran", "rerunning"], rewrite: ["rewrote", "rewriting"], run: ["ran", "running"],
  scan: ["scanned", "scanning"], see: ["saw", "seeing"], send: ["sent", "sending"], set: ["set", "setting"], ship: ["shipped", "shipping"],
  show: ["showed", "showing"], skip: ["skipped", "skipping"], split: ["split", "splitting"], stop: ["stopped", "stopping"], strip: ["stripped", "stripping"],
  submit: ["submitted", "submitting"], swap: ["swapped", "swapping"], take: ["took", "taking"], teach: ["taught", "teaching"], trim: ["trimmed", "trimming"],
  undo: ["undid", "undoing"], write: ["wrote", "writing"],
};

const REGULAR = new Set(`add adjust align allow apply ask assert attach bisect boot bump bundle call click capture change check clean clear clone close collect compare compile
  confirm connect convert copy count create debug delete deploy derive detect diff disable dismiss document download dump edit enable ensure exercise export extract fetch fill finish
  fix follow force format generate grab group identify ignore import include inject inspect install keep kill launch link list load locate log look mark measure merge
  mint mirror move name note open pack parse paste patch pick ping point poll post prepare print probe profile prove publish pull push query reapply rebase
  record refresh register reinstall reload remove rename render reorder repair replace reply reproduce request reset resolve restart restore resume retarget
  retry return reuse review reword roll save schedule search seed select serve simulate sort stage start stash summarize switch sync tag tail tell test touch trace
  translate try typecheck unstage update upload use validate verify view wait walk watch wire wrap`.split(/\s+/));

const CLAUSE_VERB_NEEDS_OBJECT = new Set(["build", "change", "check", "count", "diff", "edit", "link", "list", "log", "mark", "name", "note", "plan", "point", "post", "print", "profile", "push", "pull", "record", "render", "request", "review", "run", "set", "stage", "start", "stop", "tag", "test", "trace", "update", "use", "view", "watch"]);
const DETERMINER = /^(?:the|a|an|its|their|this|that|these|those|each|every|all|both|any|it|them)$/i;

export type DescriptionTense = "past" | "ongoing";

function inflected(word: string, tense: DescriptionTense): string | null {
  const hyphen = word.lastIndexOf("-");
  if (hyphen > 0) {
    const tail = inflected(word.slice(hyphen + 1), tense);
    return tail && word.slice(0, hyphen + 1) + tail;
  }
  const lower = word.toLowerCase();
  const form = tense === "past" ? 0 : 1;
  const irregular = IRREGULAR[lower];
  let out: string;
  if (irregular) out = irregular[form];
  else if (!REGULAR.has(lower)) return null;
  else if (/[^aeiou]y$/.test(lower)) out = form === 0 ? `${lower.slice(0, -1)}ied` : `${lower}ing`;
  else if (/e$/.test(lower) && !/ee$/.test(lower)) out = form === 0 ? `${lower}d` : `${lower.slice(0, -1)}ing`;
  else out = lower + (form === 0 ? "ed" : "ing");
  return word[0] === word[0].toUpperCase() ? out[0].toUpperCase() + out.slice(1) : out;
}

/** A tool's imperative description ("Run the tests") in another tense: "past" reads "Ran the tests", "ongoing" reads "Running the tests". Words not recognised as verbs stay as written. */
export function inflectDescription(description: string, tense: DescriptionTense): string {
  const text = String(description ?? "").trim();
  const words = text.split(" ");
  const first = words[0].replace(/[,.;:]$/, "");
  const head = inflected(first, tense);
  if (!head) return text;
  words[0] = head + words[0].slice(first.length);
  for (let at = 1; at < words.length; at += 1) {
    if (words[at - 1].toLowerCase() !== "and" && words[at - 1].toLowerCase() !== "then" && !words[at - 1].endsWith(",")) continue;
    const plain = words[at].replace(/[,.;:]$/, "");
    const next = inflected(plain, tense);
    if (!next) continue;
    const beside = at <= 2 || at === words.length - 1;
    const objectFollows = DETERMINER.test(words[at + 1] ?? "");
    if (CLAUSE_VERB_NEEDS_OBJECT.has(plain.toLowerCase()) && !beside && !objectFollows) continue;
    words[at] = next + words[at].slice(plain.length);
  }
  return words.join(" ");
}

const COUNTED = [
  { id: "terminal", one: "ran a command", many: "ran {count} commands" },
  { id: "file-edit", one: "edited a file", many: "edited {count} files" },
  { id: "read", one: "read a file", many: "read {count} files" },
  { id: "search", one: "searched for a pattern", many: "searched for {count} patterns" },
  { id: "web_search", one: "searched the web", many: "searched the web {count} times" },
  { id: "web_fetch", one: "fetched a page", many: "fetched {count} pages" },
  { id: "page", one: "opened a page", many: "opened {count} pages" },
  { id: "page-read", one: "read a page", many: "read {count} pages" },
  { id: "page-act", one: "clicked or typed on a page", many: "clicked or typed {count} times" },
  { id: "screenshot", one: "took a screenshot", many: "took {count} screenshots" },
  { id: "browser", one: "used the browser", many: "used the browser {count} times" },
  { id: "mac", one: "used this Mac", many: "used this Mac {count} times" },
  { id: "delegate", one: "ran an agent", many: "ran {count} agents" },
  { id: "wait", one: "waited for an agent", many: "waited for agents {count} times" },
  { id: "skill", one: "followed a skill", many: "followed {count} skills" },
  { id: "todo", one: "updated the plan", many: "updated the plan {count} times" },
  { id: "ask", one: "asked you a question", many: "asked you {count} questions" },
  { id: "app", one: "used a connected app", many: "used connected apps {count} times" },
  { id: "other", one: "took a step", many: "took {count} steps" },
] as const;

/** One tool call of a run, as a run's one-line summary counts it. */
export type WorkRunStep = { family: string; rawName?: string; path?: string };
type Translate = (text: string, values?: Record<string, string | number>) => string;

function countedAs(step: WorkRunStep): string {
  const family = step.family.toLowerCase();
  if (family === "edit" || family === "write" || family === "notebookedit") return "file-edit";
  if (family === "grep" || family === "glob") return "search";
  const raw = step.rawName ?? "";
  if (/(?:^|_)(?:navigate|open_url|goto)$/i.test(raw)) return "page";
  if (/(?:^|_)(?:screenshot|zoom)$/i.test(raw)) return "screenshot";
  if (/browser|chrome/i.test(raw)) {
    if (/__(?:read_page|get_page_text|find|console_messages|read_console_messages|network_requests|read_network_requests|list_tabs|tabs_context(?:_mcp)?|wait_for)$/i.test(raw)) return "page-read";
    if (/__(?:click|type|press_key|scroll|select_option|form_input|hover|fill|upload_file|drag|handle_dialog)$/i.test(raw)) return "page-act";
    return "browser";
  }
  if (/^computer_use$|agentsky-mac__|computer-use__/i.test(raw)) return "mac";
  if (/^(?:ask_user|askuserquestion|request_user_input)$/i.test(raw) || family === "ask_user") return "ask";
  if (/^(?:wait|wait_agent|wait_for_agents?)$/i.test(raw)) return "wait";
  if (COUNTED.some((entry) => entry.id === family)) return family;
  return /^mcp__/i.test(raw) ? "app" : "other";
}

/** A tool's own name as a run's line can show it: "TaskOutput", "lint_check" read as "lint check". */
function toolWords(raw: string): string {
  return raw.replace(/_+/g, " ").trim();
}

/**
 * Several calls in one line, counted by what they did, the most frequent first: "Ran 11 commands, edited 2 files". The
 * same file edited or read twice counts once. Calls of a kind the line has no words for are named by their tool when
 * they are all one tool ("used TaskOutput"), never as a bare "took a step".
 */
export function workRunTitle(steps: readonly WorkRunStep[], translate: Translate, separator: string): string {
  const counts = new Map<string, { calls: number; paths: Set<string>; names: Set<string> }>();
  for (const step of steps) {
    const id = countedAs(step);
    const entry = counts.get(id) ?? { calls: 0, paths: new Set<string>(), names: new Set<string>() };
    entry.calls += 1;
    if (step.path) entry.paths.add(step.path);
    if (step.rawName) entry.names.add(step.rawName);
    counts.set(id, entry);
  }
  const named = (id: string, count: number): string | null => {
    const names = counts.get(id)!.names;
    if (id !== "other" || names.size !== 1) return null;
    const tool = toolWords([...names][0]!);
    if (!tool) return null;
    return count === 1 ? translate("used {tool}", { tool }) : translate("used {tool} {count} times", { tool, count });
  };
  const quantity = (id: string) => {
    const { calls, paths } = counts.get(id)!;
    return (id === "file-edit" || id === "read") && paths.size ? paths.size : calls;
  };
  const text = COUNTED.filter(({ id }) => counts.has(id))
    .map((entry) => ({ entry, count: quantity(entry.id) }))
    .sort((a, b) => b.count - a.count)
    .map(({ entry, count }) => named(entry.id, count) ?? (count === 1 ? translate(entry.one) : translate(entry.many, { count })))
    .join(separator);
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}
