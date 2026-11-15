// sky task export — one task's session record written as a Harbor task
// directory (https://docs.harborframework.com/tasks/overview): instruction.md,
// task.toml, environment/, tests/ (a rubric and an LLM judge), solution/ (the
// task's files and the adopted result), rollout/ (the record itself) and, when
// people revised the work, steps/step-N/ with one cut point per revision.
//
// The record is docs/asteroids/architecture/session-record.md: the task's
// threads (GET /sessions/{id}/threads), each thread's events (GET /sessions/
// {id}/events), the root's goal (GET /sessions/{id}/goal) and its files
// (GET /tasks/{id}/files). Text leaves the machine redacted the same way an
// import does (the shared @agent/spec redactor) plus the names the caller
// passes with --redact. Nothing here decides who won: the adopted session is
// the one a human.decision names, or none.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stringify as stringifyToml } from "smol-toml";
import { redactImportPlainText } from "@agent/spec";
import { api, ApiError } from "./api.js";
import { listTaskFiles, readTaskFile, type TaskFile } from "./task-files.js";

export type Thread = {
  id: string;
  parent_id: string | null;
  root_id: string;
  relation: "primary" | "helper" | "handoff" | "child";
  source: string;
  agent: { id: string | null; harness: string; model: string };
  status: string;
  title: string | null;
  usage: { spent_usd_micros: string; tool_calls: number };
  environment?: TaskEnvironment | null;
  created_at: string;
};

export type TaskEnvironment = { repo?: string; commit?: string; branch?: string; instructions_hash?: string; digest?: string; cwd?: string };

export type HistoryEvent = {
  id?: string;
  rowId?: number;
  type: string;
  at?: string;
  text?: string;
  content?: Array<{ type: string; text?: string }>;
  kind?: string;
  value?: boolean | null;
  reason?: string | null;
  target_session_id?: string | null;
  ref?: string | null;
  [key: string]: unknown;
};

export type Goal = {
  objective: string;
  criteria: Array<{ id: string; text: string; command?: string }>;
  criteria_source?: string;
  status?: string;
  last_evaluation?: { result?: string; explanation?: string; criteria?: Array<{ id: string; verdict: string; reason?: string }> } | null;
} | null;

export type TaskRecord = {
  task_id: string;
  exported_at: string;
  title: string | null;
  threads: Thread[];
  /** Events by thread id, oldest first, as GET /events returned them. */
  events: Record<string, HistoryEvent[]>;
  goal: Goal;
  files: TaskFile[];
  completion_answer: { did_the_job: boolean; answered_at: string } | null;
  /** The root thread's environment as its client recorded it; environment/ is built from it. */
  environment?: TaskEnvironment | null;
};

export type Tier = "gold" | "silver" | "exploratory";

export type ExportOptions = {
  tier: Tier;
  /** `Real Name=Alias` pairs applied to every text the export carries. */
  redactNames: Array<{ name: string; alias: string }>;
  /** The task's files, read by the caller; the builder only places them. */
  fileBytes?: Map<string, Uint8Array>;
};

const TEXT_MAX = 20_000;

/** Every text the export carries goes through here: the shared secret redactor, then the caller's names. */
export function scrub(text: string, names: ExportOptions["redactNames"]): string {
  let out = redactImportPlainText(text).text;
  for (const { name, alias } of names) {
    if (!name) continue;
    out = out.split(name).join(alias);
  }
  return out.length > TEXT_MAX ? `${out.slice(0, TEXT_MAX)}\n…[cut]` : out;
}

function textOf(event: HistoryEvent): string {
  if (typeof event.text === "string" && event.text.trim()) return event.text;
  if (Array.isArray(event.content)) {
    return event.content.map((block) => (block.type === "text" && typeof block.text === "string" ? block.text : "")).filter(Boolean).join("\n");
  }
  return "";
}

/** The person's first message on the root thread: what the task was. */
export function firstAsk(record: TaskRecord): string | null {
  const root = record.threads.find((thread) => thread.relation === "primary") ?? record.threads[0];
  if (!root) return null;
  for (const event of record.events[root.id] ?? []) {
    if (event.type === "user.message") {
      const text = textOf(event).trim();
      if (text) return text;
    }
  }
  return null;
}

/** The decisions people recorded, across every thread, oldest first. */
export function decisionsOf(record: TaskRecord): Array<HistoryEvent & { thread_id: string }> {
  const out: Array<HistoryEvent & { thread_id: string }> = [];
  for (const thread of record.threads) {
    for (const event of record.events[thread.id] ?? []) {
      if (event.type === "human.decision" || event.type === "outcome.observed") out.push({ ...event, thread_id: thread.id });
    }
  }
  return out.sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
}

/** The session a person adopted, by an adopt decision or a vote — or null: nothing is inferred. */
export function adoptedSession(record: TaskRecord): string | null {
  const decisions = decisionsOf(record).filter((event) => event.type === "human.decision");
  for (const event of [...decisions].reverse()) {
    if (event.kind === "adopt") return event.target_session_id ?? event.thread_id;
    if (event.kind === "vote" && event.target_session_id) return event.target_session_id;
  }
  return null;
}

/** Each revise or rerun decision on the root is a cut point; the person's next
 *  message after it is that step's instruction. */
export function stepsOf(record: TaskRecord, names: ExportOptions["redactNames"]): Array<{ at: string; instruction: string }> {
  const root = record.threads.find((thread) => thread.relation === "primary") ?? record.threads[0];
  if (!root) return [];
  const events = record.events[root.id] ?? [];
  const steps: Array<{ at: string; instruction: string }> = [];
  events.forEach((event, index) => {
    if (event.type !== "human.decision" || (event.kind !== "revise" && event.kind !== "rerun")) return;
    const next = events.slice(index + 1).find((later) => later.type === "user.message" && textOf(later).trim());
    const words = next ? textOf(next) : (event.reason ?? "");
    if (!words.trim()) return;
    steps.push({ at: event.at ?? "", instruction: scrub(words, names) });
  });
  return steps;
}

export type Rubric = {
  version: 1;
  source: "goal" | "instruction";
  criteria: Array<{ id: string; text: string; must: boolean; source: string; command?: string; last_verdict?: string }>;
};

/** The rubric: the goal's criteria when the task had a goal, each cited to the
 *  goal; otherwise one derived criterion from the instruction, marked so. */
export function rubricOf(record: TaskRecord, instruction: string, names: ExportOptions["redactNames"]): Rubric {
  if (record.goal && record.goal.criteria.length) {
    const verdicts = new Map((record.goal.last_evaluation?.criteria ?? []).map((row) => [row.id, row.verdict]));
    return {
      version: 1,
      source: "goal",
      criteria: record.goal.criteria.map((criterion) => ({
        id: criterion.id,
        text: scrub(criterion.text, names),
        must: true,
        source: `goal criterion ${criterion.id}`,
        ...(criterion.command ? { command: criterion.command } : {}),
        ...(verdicts.has(criterion.id) ? { last_verdict: verdicts.get(criterion.id)! } : {}),
      })),
    };
  }
  return {
    version: 1,
    source: "instruction",
    criteria: [{ id: "c1", text: `The deliverable does what the instruction asks: ${instruction.split("\n")[0]?.slice(0, 300) ?? ""}`, must: true, source: "derived from the instruction; no goal was set" }],
  };
}

const JUDGE_PY = String.raw`#!/usr/bin/env python3
"""Harbor verifier: grade the agent's output against tests/rubric.json with an LLM judge.

Reads every file under /workspace/outputs (falling back to /workspace) and asks the judge
model, criterion by criterion, for a yes/no with quoted evidence. Writes
/logs/verifier/reward.json ({"reward": 0|1, "criteria": [...]}) and reward.txt.
Model and key come from the environment (JUDGE_MODEL, JUDGE_API_KEY, JUDGE_BASE_URL);
nothing secret is in this file. Reward is 1 only when every MUST criterion passes.
"""
import json, os, pathlib, sys, urllib.request

HERE = pathlib.Path(__file__).resolve().parent
RUBRIC = json.loads((HERE / "rubric.json").read_text())
OUT_DIR = pathlib.Path(os.environ.get("HARBOR_OUTPUTS", "/workspace/outputs"))
if not OUT_DIR.exists():
    OUT_DIR = pathlib.Path("/workspace")
LOGS = pathlib.Path(os.environ.get("HARBOR_VERIFIER_LOGS", "/logs/verifier"))
LOGS.mkdir(parents=True, exist_ok=True)

def collect(limit=200_000):
    parts, size = [], 0
    for path in sorted(p for p in OUT_DIR.rglob("*") if p.is_file()):
        if any(s in path.parts for s in (".git", "node_modules", "__pycache__")):
            continue
        try:
            text = path.read_text(errors="replace")
        except OSError:
            continue
        chunk = f"\n===== {path.relative_to(OUT_DIR)} =====\n{text}"
        if size + len(chunk) > limit:
            break
        parts.append(chunk); size += len(chunk)
    return "".join(parts)

def ask(prompt):
    base = os.environ.get("JUDGE_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    body = json.dumps({"model": os.environ.get("JUDGE_MODEL", "gpt-5.5"), "temperature": 0,
                       "messages": [{"role": "user", "content": prompt}]}).encode()
    req = urllib.request.Request(f"{base}/chat/completions", data=body, headers={
        "content-type": "application/json", "authorization": f"Bearer {os.environ['JUDGE_API_KEY']}"})
    with urllib.request.urlopen(req, timeout=120) as res:
        return json.load(res)["choices"][0]["message"]["content"]

def grade(criterion, evidence):
    prompt = (
        "You grade one requirement of a task against the agent's output.\n"
        f"Requirement: {criterion['text']}\n"
        "Answer as JSON only: {\"pass\": true|false, \"evidence\": \"<quote from the output, or why it is missing>\"}.\n"
        "Pass only when the output itself shows the requirement met.\n\nOUTPUT:\n" + evidence)
    raw = ask(prompt).strip()
    start, end = raw.find("{"), raw.rfind("}")
    verdict = json.loads(raw[start:end + 1]) if start >= 0 else {"pass": False, "evidence": raw[:300]}
    return {"id": criterion["id"], "must": criterion.get("must", True), "pass": bool(verdict.get("pass")), "evidence": str(verdict.get("evidence", ""))[:1000]}

def main():
    evidence = collect()
    results = [grade(c, evidence) for c in RUBRIC["criteria"]]
    reward = 1 if results and all(r["pass"] for r in results if r["must"]) else 0
    (LOGS / "reward.json").write_text(json.dumps({"reward": reward, "criteria": results}, indent=2))
    (LOGS / "reward.txt").write_text(f"{reward}\n")
    print(json.dumps({"reward": reward, "passed": sum(r["pass"] for r in results), "total": len(results)}))
    return 0

if __name__ == "__main__":
    sys.exit(main())
`;

const TEST_SH = `#!/usr/bin/env bash
# Harbor verifier entry point: the judge reads tests/rubric.json and writes /logs/verifier/reward.json.
set -euo pipefail
cd "$(dirname "$0")"
exec python3 judge.py
`;

const SOLVE_SH = `#!/usr/bin/env bash
# Reference solution: the files the task's sessions produced, as the person left them.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p /workspace/outputs
if [ -d files ]; then cp -R files/. /workspace/outputs/; fi
`;

/** The task directory as a map of relative path → content. Pure: no network, no disk. */
export function buildHarborTask(record: TaskRecord, opts: ExportOptions): Map<string, string | Uint8Array> {
  const names = opts.redactNames;
  const out = new Map<string, string | Uint8Array>();
  const ask = record.goal?.objective ?? firstAsk(record) ?? record.title ?? "Complete the task described by the workspace.";
  const instruction = scrub(ask, names);
  const root = record.threads.find((thread) => thread.relation === "primary") ?? record.threads[0];
  const harnesses = [...new Set(record.threads.map((thread) => thread.agent.harness))];
  const decisions = decisionsOf(record);
  const adopted = adoptedSession(record);
  const steps = stepsOf(record, names);
  const idHash = createHash("sha256").update(record.task_id).digest("hex").slice(0, 16);

  out.set("instruction.md", `${instruction.trim()}\n\nWrite your deliverables under /workspace/outputs.\n`);
  out.set(
    "task.toml",
    stringifyToml({
      metadata: {
        name: `agentsky-${idHash}`,
        tier: opts.tier,
        source: "agentsky-session-record",
        source_task: idHash,
        exported_at: record.exported_at,
        harnesses,
        has_goal: Boolean(record.goal),
        decisions: decisions.length,
        steps: steps.length,
        adopted_session: adopted ?? "",
        did_the_job: record.completion_answer?.did_the_job ?? "unknown",
      },
      verifier: { kind: "rubric_judge", rubric: "tests/rubric.json", reward: "/logs/verifier/reward.json" },
    }),
  );
  const env = record.environment ?? root?.environment ?? null;
  if (env && typeof env.repo === "string" && typeof env.commit === "string") {
    out.set(
      "environment/Dockerfile",
      `FROM node:22-bookworm\nRUN apt-get update && apt-get install -y --no-install-recommends git python3 && rm -rf /var/lib/apt/lists/*\nWORKDIR /workspace\nRUN git clone ${env.repo} repo && cd repo && git checkout ${env.commit}\n`,
    );
  } else {
    out.set(
      "environment/README.md",
      "This task is a real execution, not a resettable environment: the record carries no repository and commit to rebuild from.\n" +
        "Author environment/Dockerfile by hand from solution/files (the task's own files at export) before running it with Harbor, or keep it as trajectory data.\n",
    );
  }
  const rubric = rubricOf(record, instruction, names);
  out.set("tests/rubric.json", `${JSON.stringify(rubric, null, 2)}\n`);
  out.set("tests/judge.py", JUDGE_PY);
  out.set("tests/test.sh", TEST_SH);
  out.set("solution/solve.sh", SOLVE_SH);
  out.set(
    "solution/deliverables.json",
    `${JSON.stringify({ files: record.files.map((file) => ({ path: file.path, bytes: file.size_bytes ?? null })), adopted_session: adopted }, null, 2)}\n`,
  );
  for (const [path, bytes] of opts.fileBytes ?? []) out.set(`solution/files/${path}`, bytes);
  const scrubbedEvents: Record<string, HistoryEvent[]> = {};
  for (const [threadId, events] of Object.entries(record.events)) {
    scrubbedEvents[threadId] = events.map((event) => ({
      ...event,
      ...(typeof event.text === "string" ? { text: scrub(event.text, names) } : {}),
      ...(Array.isArray(event.content)
        ? { content: event.content.map((block) => (typeof block.text === "string" ? { ...block, text: scrub(block.text, names) } : block)) }
        : {}),
      ...(typeof event.reason === "string" ? { reason: scrub(event.reason, names) } : {}),
      ...("parts" in event ? { parts: undefined } : {}),
    }));
  }
  out.set("rollout/record.json", `${JSON.stringify({ ...record, title: record.title ? scrub(record.title, names) : null, events: scrubbedEvents, goal: record.goal ? { ...record.goal, objective: scrub(record.goal.objective, names) } : null }, null, 2)}\n`);
  out.set("rollout/decisions.json", `${JSON.stringify(decisions.map((event) => ({ ...event, reason: typeof event.reason === "string" ? scrub(event.reason, names) : event.reason })), null, 2)}\n`);
  steps.forEach((step, index) => {
    out.set(`steps/step-${index + 1}/instruction.md`, `${step.instruction.trim()}\n`);
  });
  return out;
}

async function pagedEvents(sessionId: string): Promise<HistoryEvent[]> {
  const events: HistoryEvent[] = [];
  let cursor: string | null = null;
  for (;;) {
    const query = new URLSearchParams({ limit: "500" });
    if (cursor) query.set("cursor", cursor);
    const page: { events: HistoryEvent[]; cursor: string | null; hasMore: boolean } = await api("GET", `/sessions/${encodeURIComponent(sessionId)}/events?${query}`);
    events.push(...page.events);
    if (!page.hasMore || !page.cursor) return events;
    cursor = page.cursor;
  }
}

/** The record of one task from the API. */
export async function fetchTaskRecord(taskRef: string): Promise<TaskRecord> {
  const { task } = await api<{ task: { id: string; title?: string | null; completion_answer: TaskRecord["completion_answer"] } }>("GET", `/tasks/${encodeURIComponent(taskRef)}`);
  const { threads } = await api<{ threads: Thread[] }>("GET", `/sessions/${encodeURIComponent(task.id)}/threads`);
  const events: Record<string, HistoryEvent[]> = {};
  for (const thread of threads) events[thread.id] = await pagedEvents(thread.id);
  let goal: Goal = null;
  try {
    goal = (await api<{ goal: Goal }>("GET", `/sessions/${encodeURIComponent(task.id)}/goal`)).goal;
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
  }
  let files: TaskFile[] = [];
  try {
    files = await listTaskFiles(task.id);
  } catch (error) {
    if (!(error instanceof ApiError && (error.status === 404 || error.status === 503))) throw error;
  }
  const root = threads.find((thread) => thread.relation === "primary") ?? threads[0];
  return { task_id: task.id, exported_at: new Date().toISOString(), title: task.title ?? null, threads, events, goal, files, completion_answer: task.completion_answer ?? null, environment: root?.environment ?? null };
}

const FILE_BYTES_MAX = 50 * 1024 * 1024;

/** Fetch the record, read the files, build the directory, write it. */
export async function exportTaskHarbor(taskRef: string, outDir: string, opts: Omit<ExportOptions, "fileBytes">): Promise<{ written: string[]; record: TaskRecord }> {
  const record = await fetchTaskRecord(taskRef);
  const fileBytes = new Map<string, Uint8Array>();
  let total = 0;
  for (const file of record.files) {
    if (total + (file.size_bytes ?? 0) > FILE_BYTES_MAX) break;
    const bytes = await readTaskFile(record.task_id, file.path);
    total += bytes.byteLength;
    fileBytes.set(file.path, bytes);
  }
  const files = buildHarborTask(record, { ...opts, fileBytes });
  const written: string[] = [];
  for (const [path, content] of files) {
    const target = join(outDir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, typeof content === "string" ? { mode: path.endsWith(".sh") || path.endsWith(".py") ? 0o755 : 0o644 } : undefined);
    written.push(path);
  }
  return { written, record };
}

/** `--redact "Ada Lovelace=Person A"` → {name, alias}; a bare name becomes "[name]". */
export function parseRedactNames(values: string[] | undefined): ExportOptions["redactNames"] {
  return (values ?? []).map((value) => {
    const index = value.indexOf("=");
    if (index < 0) return { name: value.trim(), alias: "[redacted]" };
    return { name: value.slice(0, index).trim(), alias: value.slice(index + 1).trim() || "[redacted]" };
  }).filter((pair) => pair.name);
}
