import { redactText } from "./redact.mjs";

const DELEGATE_TOOLS = new Set(["agent", "delegate", "delegate_task", "task", "spawn_agent"]);
const PDF_REFERENCE = /\.pdf(?:$|[?#])/i;
const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/;

const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const callId = (item) => String(item.key ?? "").replace(/^tool:/, "");

function insert(level, segments, depth, prefix, added, removed) {
  const name = segments[depth];
  const path = prefix === "/" ? `/${name}` : prefix ? `${prefix}/${name}` : name;
  const last = depth === segments.length - 1;
  let node = level.get(name);
  if (!node) {
    node = { name, path, isDir: !last, additions: 0, deletions: 0, children: new Map() };
    level.set(name, node);
  }
  node.additions += added;
  node.deletions += removed;
  if (!last) insert(node.children, segments, depth + 1, path, added, removed);
}

function settle(level) {
  return [...level.values()]
    .map((node) => ({ ...node, children: settle(node.children) }))
    .sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name)));
}

const WORKSPACE_ROOTS = ["/data/workspace", "/home/user/workspace", "/workspace"];

/** A changed file's path as a person reads it: from the workspace's own folder, without a cloud computer's root. */
export function workspacePath(path) {
  const workspace = WORKSPACE_ROOTS.find((candidate) => path.startsWith(`${candidate}/`));
  return workspace ? path.slice(workspace.length + 1) : path;
}

/**
 * The edited files as a directory tree, as the web's Changes tab draws it, from the workspace's own folder (a cloud
 * computer's `/data/workspace` is left out, so paths read as they do in the repository): directories first, then files, each with the lines the agent's edits wrote
 * (`additions`) and replaced (`deletions`); a directory sums its children.
 * `files` is `changedFiles(items)`.
 */
export function diffstatTree(files) {
  const root = new Map();
  for (const file of files) {
    const workspace = WORKSPACE_ROOTS.find((candidate) => file.path.startsWith(`${candidate}/`));
    const segments = (workspace ? file.path.slice(workspace.length) : file.path).replace(/^\//, "").split("/").filter(Boolean);
    if (segments.length) insert(root, segments, 0, workspace ?? (file.path.startsWith("/") ? "/" : ""), file.added, file.removed);
  }
  return settle(root);
}

/** What a tree adds up to: files, lines written and lines replaced. */
export function diffstatTotals(nodes) {
  let additions = 0;
  let deletions = 0;
  let files = 0;
  const walk = (level) => {
    for (const node of level) {
      if (node.isDir) walk(node.children);
      else {
        additions += node.additions;
        deletions += node.deletions;
        files += 1;
      }
    }
  };
  walk(nodes);
  return { additions, deletions, files };
}

/** `+12 −3`, or `changed` when an edit wrote and replaced nothing countable. */
export function formatStat(additions, deletions) {
  const parts = [];
  if (additions > 0) parts.push(`+${additions}`);
  if (deletions > 0) parts.push(`−${deletions}`);
  return parts.join(" ") || "changed";
}

/** Whether a tool hands work to another agent: Claude Code's Task, Codex's spawn_agent, and the like. */
export function isDelegateTool(name) {
  return DELEGATE_TOOLS.has(String(name ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_"));
}

function resultText(result) {
  if (typeof result === "string") return result;
  const fields = record(result);
  const text = [fields.result, fields.output, fields.stdout, fields.text, fields.content].find((value) => typeof value === "string");
  if (text) return text;
  const parts = Array.isArray(fields.content) ? fields.content : [];
  return parts.map((part) => record(part).text).filter((value) => typeof value === "string").join("\n");
}

/** `read(items)`, answered once per items array: a panel asks on every draw, and a long thread's scan outlasts a frame. */
export function oncePerItems(read) {
  const known = new WeakMap();
  return (items) => {
    if (!known.has(items)) known.set(items, read(items));
    return known.get(items);
  };
}

function oncePerItem(read) {
  const known = new WeakMap();
  return (item) => {
    if (!known.has(item)) known.set(item, read(item));
    return known.get(item);
  };
}

/** A native child's reported phase, as the web's Background tasks reads it (trace-ui-react child-snapshots.ts). */
const CHILD_PHASES = {
  pendingInit: { status: "running", word: "Last reported: Starting" },
  running: { status: "running", word: "Last reported: Running" },
  completed: { status: "done", word: "Result received" },
  interrupted: { status: "stopped", word: "Interrupted" },
  errored: { status: "failed", word: "Failed" },
  shutdown: { status: "stopped", word: "Closed" },
  notFound: { status: "failed", word: "Not found" },
};

/**
 * The children a harness reports natively (Codex's collaborating agents), one row per child however many calls
 * reported on it, in the order they first appeared, as the web lists them. A child is known only from what its
 * parent last observed, so a running one reads "Last reported"; stopping it asks the parent, by the child's id.
 */
function childTasks(items) {
  const children = new Map();
  for (const item of items) {
    if (item.kind !== "tool") continue;
    const payload = record(item.result);
    if (payload.type !== "collabAgentToolCall" || !Array.isArray(payload.receiverThreadIds)) continue;
    const states = record(payload.agentsStates);
    for (const childId of payload.receiverThreadIds) {
      if (typeof childId !== "string" || !childId) continue;
      const previous = children.get(childId);
      const state = record(states[childId]);
      const phase = Object.hasOwn(CHILD_PHASES, state.status) ? CHILD_PHASES[state.status] : null;
      children.set(childId, {
        id: `child:${childId}`,
        child: true,
        childId,
        name: redactText(childId),
        prompt: typeof payload.prompt === "string" ? redactText(payload.prompt) : previous?.prompt ?? "",
        status: phase?.status ?? "stopped",
        statusWord: phase?.word ?? "Status unavailable",
        sourceCallIds: [...new Set([...(previous?.sourceCallIds ?? []), callId(item)])],
        at: previous?.at ?? item.at ?? "",
        durationMs: null,
        result: typeof state.message === "string" ? redactText(state.message).slice(0, 8000) : previous?.result ?? "",
      });
    }
  }
  return [...children.values()];
}

/**
 * The background tasks the agent started, in order: the children a harness reports natively, one row each, then
 * the delegate calls, each with what it was asked to do, whether it is still running, how long it took and what it
 * returned. A call that only reports on native children is not a task of its own (the web's dedupe).
 */
export const backgroundTasks = oncePerItems((items) => {
  return [...childTasks(items), ...items.filter((item) => item.kind === "tool" && isDelegateTool(item.name) && record(item.result).type !== "collabAgentToolCall").map((item) => {
    const args = record(item.args);
    const name = [args.agent, args.description, args.task].find((value) => typeof value === "string" && value.trim()) ?? "Subtask";
    const prompt = [args.task, args.prompt].find((value) => typeof value === "string") ?? "";
    const status = item.outcome === undefined ? "running" : item.outcome === "ok" ? "done" : item.outcome === "cancelled" ? "stopped" : "failed";
    const started = Date.parse(item.at ?? "");
    const ended = Date.parse(item.endedAt ?? "");
    return {
      id: callId(item),
      name: redactText(name).slice(0, typeof args.agent === "string" ? 200 : 40),
      prompt: redactText(prompt),
      status,
      at: item.at ?? "",
      durationMs: Number.isFinite(started) && Number.isFinite(ended) && ended >= started ? ended - started : null,
      result: item.outcome === undefined ? "" : redactText(resultText(item.result)).slice(0, 8000),
    };
  })];
});

/** What a helper's state is called, in the web's words. */
export const HELPER_STATE_WORDS = { working: "Working", waiting: "Waiting", needs_you: "Needs you", finished: "Result received", idle: "Idle", stopped: "Stopped", recorded: "Recorded", failed: "Failed" };

const HELPER_STATUS = { working: "running", finished: "done", stopped: "stopped", failed: "failed" };

/**
 * The helpers a session hired into its task, as the web lists them after the
 * agent's own delegate calls: each by its title, with its agent, state, cost
 * and status line, carrying the helper's session id so its transcript can be
 * read. A helper not working and not ended is waiting, as the web groups it.
 */
export function helperTasks(helpers) {
  const list = Array.isArray(helpers?.helpers) ? helpers.helpers : [];
  return list.filter((helper) => helper && typeof helper.id === "string").map((helper) => {
    const state = helper.state in HELPER_STATE_WORDS ? helper.state : "idle";
    const title = redactText(String(helper.title ?? "").trim() || "Helper");
    return {
      id: helper.id,
      helper: true,
      name: title,
      prompt: "",
      agentType: typeof helper.agentType === "string" ? helper.agentType : "",
      state,
      status: HELPER_STATUS[state] ?? "waiting",
      statusWord: HELPER_STATE_WORDS[state],
      costCents: Number.isFinite(helper.costCents) && helper.costCents > 0 ? helper.costCents : 0,
      at: "",
      durationMs: null,
      result: typeof helper.statusLine === "string" ? redactText(helper.statusLine) : "",
    };
  });
}

/** A helper can be asked to stop until it has ended, as the web offers it. */
export function helperStoppable(task) {
  return task.helper === true && !["finished", "stopped", "recorded", "failed"].includes(task.state);
}

/** A duration as the panel says it: 850 ms, 12 s, 3 min 4 s. */
export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min${seconds % 60 ? ` ${seconds % 60} s` : ""}`;
}

function collectPdfs(value, found, depth = 0) {
  if (typeof value === "string") {
    if (PDF_REFERENCE.test(value)) found.add(value);
  } else if (depth < 6 && value && typeof value === "object") {
    for (const child of Object.values(value)) collectPdfs(child, found, depth + 1);
  }
}

const mentionedPdfs = oncePerItem((item) => {
  const found = new Set();
  collectPdfs(item.args, found);
  collectPdfs(item.result, found);
  return found;
});

/**
 * The PDFs of a conversation, as the web's PDF tab lists them: files attached
 * to messages (openable), then PDF paths the agent's tools mentioned (named only).
 */
export const pdfEntries = oncePerItems((items) => {
  const entries = [];
  const attached = new Set();
  const mentioned = new Set();
  for (const item of items) {
    if (item.kind === "tool") {
      for (const name of mentionedPdfs(item)) mentioned.add(name);
      continue;
    }
    for (const media of Array.isArray(item.media) ? item.media : []) {
      const type = String(media.mediaType ?? "").split(";", 1)[0].trim().toLowerCase();
      const name = media.name ?? "";
      if (type !== "application/pdf" && !PDF_REFERENCE.test(name)) continue;
      const key = media.source?.fileId ?? media.source?.url ?? name;
      if (!key || attached.has(key)) continue;
      attached.add(key);
      entries.push({ key, name: name || "document.pdf", source: { ...media.source, name: name || "document.pdf", mediaType: "application/pdf" }, attached: true });
    }
  }
  const names = new Set(entries.map((entry) => entry.name));
  for (const name of mentioned) if (!names.has(name) && !attached.has(name)) entries.push({ key: name, name, source: null, attached: false });
  return entries;
});

const printedPullRequests = oncePerItem((item) => [...resultText(item.result).matchAll(new RegExp(PR_URL.source, "g"))].map((match) => ({ url: match[0], number: Number(match[1]) })));

/** The pull requests the agent's commands printed, newest last, each once. */
export const pullRequests = oncePerItems((items) => {
  const found = new Map();
  for (const item of items) {
    if (item.kind !== "tool" || item.outcome !== "ok") continue;
    for (const request of printedPullRequests(item)) {
      found.delete(request.url);
      found.set(request.url, request);
    }
  }
  return [...found.values()];
});

function quote(value) {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

/**
 * The web's samples for sending this session a message from your own code,
 * word for word: curl, Python and JavaScript against `baseUrl`.
 */
export function sessionSnippets({ sessionId, baseUrl, prompt = "hello" }) {
  const promptJson = JSON.stringify(prompt);
  const payload = JSON.stringify({ events: [{ type: "user.message", content: [{ type: "text", text: prompt }] }] });
  const curl = `# Requires curl 7.76+
set -euo pipefail
: "\${SKY_API_TOKEN:?Set SKY_API_TOKEN first}"

BASE_URL=${quote(baseUrl)}
SESSION_ID=${quote(sessionId)}
PAYLOAD=${quote(payload)}

# Open the SSE stream first so no reply event is missed.
(
  sleep 0.5
  curl --fail-with-body --silent --show-error \\
    --request POST "$BASE_URL/sessions/$SESSION_ID/events" \\
    --header "Authorization: Bearer $SKY_API_TOKEN" \\
    --header "Content-Type: application/json" \\
    --data "$PAYLOAD" >&2
) &

curl --fail-with-body --silent --show-error --no-buffer \\
  "$BASE_URL/sessions/$SESSION_ID/stream" \\
  --header "Authorization: Bearer $SKY_API_TOKEN"`;

  const python = `import json
import os
import threading
import time

import requests

BASE_URL = ${JSON.stringify(baseUrl)}
SESSION_ID = ${JSON.stringify(sessionId)}
TOKEN = os.environ["SKY_API_TOKEN"]
HEADERS = {"Authorization": f"Bearer {TOKEN}"}

def stream_reply() -> None:
    with requests.get(
        f"{BASE_URL}/sessions/{SESSION_ID}/stream",
        headers=HEADERS,
        stream=True,
        timeout=(10, None),
    ) as response:
        response.raise_for_status()
        for line in response.iter_lines(decode_unicode=True):
            if not line or not line.startswith("data: "):
                continue
            event = json.loads(line[6:])
            if event.get("type") == "agent.message":
                for part in event.get("parts", []):
                    if part.get("type") == "text":
                        print(part.get("text", ""), end="", flush=True)
            if event.get("type") == "session.status_idle":
                return

stream = threading.Thread(target=stream_reply, daemon=True)
stream.start()
time.sleep(0.3)

response = requests.post(
    f"{BASE_URL}/sessions/{SESSION_ID}/events",
    headers={**HEADERS, "Content-Type": "application/json"},
    json={"events": [{"type": "user.message", "content": [{"type": "text", "text": ${promptJson}}]}]},
    timeout=30,
)
response.raise_for_status()
stream.join()`;

  const javascript = `// Node.js 18+; no packages required.
const BASE_URL = ${JSON.stringify(baseUrl)};
const SESSION_ID = ${JSON.stringify(sessionId)};
const TOKEN = process.env.SKY_API_TOKEN;

async function main() {
  if (!TOKEN) throw new Error("Set SKY_API_TOKEN first");

  const headers = { Authorization: \`Bearer \${TOKEN}\` };
  const streamResponse = await fetch(
    \`\${BASE_URL}/sessions/\${SESSION_ID}/stream\`,
    { headers },
  );
  if (!streamResponse.ok || !streamResponse.body) {
    throw new Error(\`Stream failed: \${streamResponse.status}\`);
  }

  const readReply = (async () => {
    const reader = streamResponse.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\\n\\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const data = frame.split("\\n").find((line) => line.startsWith("data: "));
        if (!data) continue;
        const event = JSON.parse(data.slice(6));
        if (event.type === "agent.message") {
          for (const part of event.parts ?? []) {
            if (part.type === "text") process.stdout.write(part.text ?? "");
          }
        }
        if (event.type === "session.status_idle") {
          await reader.cancel();
          return;
        }
      }
    }
  })();

  const sendResponse = await fetch(
    \`\${BASE_URL}/sessions/\${SESSION_ID}/events\`,
    {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        events: [{ type: "user.message", content: [{ type: "text", text: ${promptJson} }] }],
      }),
    },
  );
  if (!sendResponse.ok) {
    throw new Error(\`Send failed: \${sendResponse.status} \${await sendResponse.text()}\`);
  }
  await readReply;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});`;

  return { curl, python, javascript };
}
