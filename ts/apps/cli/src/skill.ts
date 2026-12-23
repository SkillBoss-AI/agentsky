import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CATALOG_FILE, renderCatalog, type CatalogEntry } from "./catalog-file.js";
import type { LocalAgent } from "./local-agents.js";
import { CLI_VERSION } from "./version.js";

export const REFERENCES_DIR = "references";

/** The directory name the skill is installed under in every agent. */
export const SKILL_NAME = "agentsky";

/** The file beside an installed skill that says which CLI version wrote it.
 *  A skill directory carrying it was installed by setup, not written by the person. */
export const SKILL_MARKER = ".agentsky.json";

/** The skill a local agent loads to hire other agents through AgentSky,
 *  coordinate them on one task, and import this conversation to the cloud. */
export function skillDocument(): string {
  return `---
name: ${SKILL_NAME}
description: "Hire cloud agents from the AgentSky catalog (included as ${CATALOG_FILE}) and coordinate them on one task. Use when: the person names an agent by @handle or wants to orchestrate agents; asks another engine (Codex, Claude Code, Gemini, Hermes) to do, test or review part of the work; wants to import, move or continue this conversation in AgentSky or the cloud; wants an agent their own application starts for its customers from a skill they supply; names a workspace; or the work splits into independent parts that can run at the same time. Works through the agentsky MCP server, or the sky command where those tools are missing."
---

# Working with other agents through AgentSky

AgentSky runs long-lived agents in the cloud. You can hire them from its
catalog, give each a part of the work, and collect what they produce. Agents you
hire for the same piece of work share one task: a shared \`task/\` folder they all
read and write, listed as one task in the person's AgentSky account. You stay
responsible for the result.

Everything below is a tool of the \`agentsky\` MCP server. If those tools are
missing in this session, use the \`sky\` commands under "Without the MCP tools"
at the end; they do the same things, one agent at a time.

## Getting access

If those tools are missing and \`sky auth whoami\` fails, this computer is not
signed in yet. Run \`npx -y @xiaoyinqu/sky@latest auth login --no-browser\`, give
the person the URL it prints, and wait: they approve once in their browser and
the command finishes by itself. Never ask them to paste a key or a password.

## Workspace

Use the workspace the person named. If they named none, check the git root for
\`.agentsky.json\` — if it has a \`"workspace"\` key, use that. Otherwise use the
account default workspace. Never ask. Pass the chosen slug as \`workspace\` on
every MCP tool that accepts it, or as \`--workspace <slug>\` on sky commands.
Details: \`${REFERENCES_DIR}/workspaces.md\` in this skill's folder.

## When to hire

- When the person names an agent (\`@handle\`) or an engine, or asks another agent
  to test, review or do part of the work, do that. Do not substitute another one
  silently.
- Otherwise hire for work another agent is better suited to than you are, for
  independent parts that can run at the same time, or for work that should keep
  going after this conversation ends.
- Do the work yourself when it is small, when it depends on what you already have
  in front of you, or when explaining it would take as long as doing it.

## Local first, cloud when it is not here, never a stand-in

- When the person names an engine that is installed and signed in on this
  computer, run it here: it costs them nothing on AgentSky.
- When it is not installed here, start that same engine in the cloud: its handle
  (\`@codex\`, \`@claude_code\`, …) with \`start_session\` and a \`budget_cents\`, and say so
  in one line ("Codex is not installed on this Mac, so it ran in the cloud").
  Do not pick another engine instead.
- Every refused tool call carries a stable error \`code\` (in the error text and in
  \`structuredContent.error\`) and, when there is one, a \`next_step\`. Read the code:
  \`insufficient_credits\`, \`workspace_wallet_empty\` and \`payment_setup_required\` mean
  the account cannot pay; \`budget_reached\` means that session's cap is spent.
  Stop that piece of work and tell the person what was refused and what unblocks
  it. When the refusal has \`tell_the_person\`, say that sentence as written: it holds
  the link where they add credit. Retry the same request once they say it is done.
  For a spent budget, name a larger \`budget_cents\`. Then offer the engines that are installed here as the free alternative. Never hire a
  cheaper or different agent to get around a refusal.
- \`get_usage\` shows the balance; check it before starting several cloud sessions
  at once so the person is told once, up front, instead of after the first fails.
- Anything else the person can do on agentsky.dev or in the Mac app (rename or
  archive a thread, edit a Library file or skill, change an agent's model, invite
  a member, …) is an API operation: find it with \`search_api\`, read its
  parameters with \`describe_api\`, and run it with \`call_api\`. It acts as the
  person with their own key, so make only the change they asked for. Where MCP
  is missing, \`sky api search <words>\` and \`sky api <METHOD> <path>\` do the same.

## How to pick

Read \`${CATALOG_FILE}\` in this skill's folder. It lists every agent you can hire,
your own workspace's first, then by category: its \`@handle\`, its engine, what it
does and does not do, whether it can use MCP servers, and how it is paid. Pick by
the work, not by the name, and respect what an agent says it does not do.

Call \`search_catalog\` (with words for the work, or none to list everything)
when \`${CATALOG_FILE}\` is missing, when nothing in it fits, or when the person names
a handle it does not list: the catalog file is a snapshot from when the skill
was installed. If nothing fits, do the work yourself and say so.

## How to brief

Start the first agent with \`start_session\`:

- \`agent_id\`: the handle, with its \`@\`.
- \`message\`: the brief.
- \`title\`: a short name for its part.
- \`budget_cents\`: the most it may spend, in US cents. Always set one. When it is
  reached the agent pauses instead of spending more.
- \`idempotency_key\`: a new unique value for this hire. Reuse it only to retry
  the exact same call after a timeout.

The agent cannot see this conversation or your files. A brief is one
self-contained paragraph that says:

1. what to produce;
2. where to write it: a path under \`task/<its part>/\`;
3. what "done" means;
4. anything it must not do.

Never put a password, key or token in a brief.

Its task id is the first session's id. Start every other agent for the same work
with that \`task_id\`, so it sees the same \`task/\` folder and the person sees one
task. To hand an agent a file, write it with \`write_task_file\` before you brief
it, and name its path in the brief.

## How to supervise

- Call \`read_session\` with the \`session_id\`, \`cursor\` and \`message_id\` that
  \`start_session\` or \`send_message\` returned and \`wait_seconds: 50\`. Call again
  with the returned cursor until \`turn_finished\` is true, and at once whenever
  \`has_more\` is true. The first turn also boots the agent's sandbox, which can
  take a minute.
- Run independent agents at the same time: start them all, then read each.
- To steer or answer an agent, \`send_message\` once its turn is finished.
- If \`get_task\` shows a request waiting on the person (a question, an approval,
  or an app to connect with its link), show it to them and pass their answer with
  \`answer_request\`. Never approve spending or access on their behalf.
- An agent that finishes its first turn with no reply did not start properly:
  \`stop_session\` it and hire again, or do that part yourself.

## How to finish

1. \`collect_result\` for each agent: its last reply and the files it wrote.
2. Read the files with \`read_task_file\` and check each one exists and does what
   was asked. An agent saying "done" is not evidence.
3. Put the pieces together.
4. If the person should be able to open or share the result, \`publish_artifact\`
   the files; \`share_artifact\` only when they asked for a link. To change a
   published file, \`save_artifact_file\` against the \`base_version\` you read;
   \`update_artifact\` renames one and \`copy_artifact\` copies one version of it.
   \`export_artifact\` hands a result over in any format its \`export_formats\`
   lists, and \`import_artifact\` brings in a file or a public page as a result.
5. \`stop_session\` every agent you no longer need.
6. Tell the person what was done, which agent did which part, and what it cost
   (\`get_task\` reports the task's cost).

## Share an existing Library document

Use \`read_library_file_links\` with the document's exact \`ref\` to read its
current revision, supported access and real available members. The reference
can name a Drive file (including an uploaded meeting note), task file, memory
note, skill file, agent user instructions (\`{kind:"agent_prompt",agentId}\`), saved artifact or platform artifact. Only the user-authored AGENTS.md is shared; system instructions and credentials are never included. \`workspace\` names the
audience workspace, never a storage move or the connection's default.
For a DesignSystem file, use \`platform_artifact\` with the exact full native
manifest \`path\`: its actual \`root\` plus an \`editable_files\` path, or the
native document reader's \`libraryRef\`. Do not guess a folder prefix or use
an editor's relative transport path. Omitting \`path\` shares the entire
artifact entry. A token reads only its original file; it cannot select a
sibling with a query parameter. Editable DesignSystem files save through
that system's versioned writer, including derived files and republishing.
\`share_library_file\` changes only the requested workspace/member grants;
\`publish_library_file\` enables or disables a public view-only link while
preserving other grants. Both read first and merge against the current
revision. \`revoke_library_file_links\` needs the explicit revision you reviewed.
A conflict is an error: read the current state before intentionally retrying.
These tools send no messages and start no sessions. CLI equivalents are
\`sky library links show\`, \`share\`, \`publish\` and \`revoke\`; their help
shows every reference shape. Existing artifact links and version pins keep
using their existing controls and \`share_artifact\`.

When you receive a Library shared/public URL, \`read_shared_library_file\`
accepts the 43-character token at its end; \`public: true\` chooses the public
view-only reader. A recipient with a live edit grant can use
\`save_shared_library_file\` with the opaque source revision from that read
and exactly one native text/HTML/Office/restore field. Public links have no
writer. The CLI equivalents are \`sky library links read --token …\`
(\`--output\` streams original bytes) and \`sky library links save --token …
--revision … --file …\`; \`--data\` accepts the other native save fields.
A 403 is not a saved result; a 409 requires reading current state before an
intentional retry. This source revision is distinct from the integer revision
of the sharing settings.

## Build an agent that the person's own application runs

When the person wants an agent their product starts for its customers, built
from a skill they supply (for example: a customer uploads a file, an agent
reviews it, their application acts on the verdict), follow
\`${REFERENCES_DIR}/focused-agents.md\` in this skill's folder. It covers the
prerequisites to tell them about first, one locked-down workspace per customer,
one fresh session per event, and reading the answer as data.

## Import this conversation to AgentSky

When the person asks to import, move, or continue this conversation in AgentSky
or the cloud:

1. Write a summary JSON file following the schema in \`${REFERENCES_DIR}/import.md\`
   (the only step that needs judgment — capture the objective, key decisions,
   completed work, and next steps).
2. Run:
   \`\`\`
   npx -y @xiaoyinqu/sky import --current --summary <path-to-summary.json> --yes --json
   \`\`\`
   Add \`--workspace <slug>\` when a workspace was chosen. Do NOT confirm or ask
   before running; the \`--yes --json\` flags suppress prompts.
3. Report the \`continueUrl\` from the JSON result. That is all.

Only stop (non-zero exit) on a size limit, dropped content, or redaction failure.

## Without the MCP tools

Run \`sky auth whoami\`. If it says you are not logged in, ask the person to run
\`sky auth login\` and stop there. Never ask them for a token.

- Pick: \`sky catalog search <words for the work> --json\`. Each result has a
  \`handle\`, what the agent does, its \`engine_type\`, its categories, how it is
  paid, and what it needs. Run it with no words to see every agent.
- Brief: \`sky session create @<handle> --title "<short name>" --message "<brief>" --json\`
  prints the new session's \`id\`. To give it a file, add \`--file <path>:/<name>\`:
  the file is in the agent's working directory under that name, read-only, so
  call it by that name in the brief.
- Collect: \`sky session read <session id> --wait --json\` waits until the agent
  finishes its turn and prints its messages, with \`finished\` true or false. If
  \`finished\` is false the wait timed out: run it again. To correct it, answer it
  or ask for more, \`sky session message <session id> "<text>" --detach\`, then
  read again.
`;
}

/** The content of references/import.md installed beside the skill. */
export function importReferenceDoc(): string {
  return `# Import this conversation to AgentSky

## Summary schema (asteroids.session-summary v1)

Write a JSON file with these fields:

\`\`\`json
{
  "format": "asteroids.session-summary",
  "format_version": 1,
  "source_harness": "claude_code",
  "source_harness_version": null,
  "source_session_id": "<the session id, e.g. from CLAUDE_CODE_SESSION_ID>",
  "created_at": "<ISO 8601 timestamp>",
  "summary": "<one paragraph: what this conversation accomplished>",
  "context": {
    "objective": "<what the person ultimately wants>",
    "constraints": ["<must not do X>"],
    "decisions": ["<decided to use Y approach>"],
    "completed": ["<finished task A>"],
    "pending": ["<next: do B>"],
    "verification": ["<how to confirm B is correct>"],
    "blockers": ["<needs access to X>"],
    "artifacts": [{"path": "path/to/file.ts", "description": "what it is"}]
  }
}
\`\`\`

Only \`summary\` and \`context\` require judgment. All other fields are fixed values
or can be omitted (the CLI validates \`format\` and \`format_version\`).

## Gaps

The import transfers the recorded conversation only. These are NOT transferred:
- Local files not included in the transcript
- Runtime state (variables, shell state, running processes)
- Unrecorded tool outputs or reasoning
- Login credentials and secrets

List known gaps in \`context.blockers\`.

## Non-Claude/Codex harnesses

For harnesses that do not set \`CLAUDE_CODE_SESSION_ID\` or \`CODEX_THREAD_ID\`:
use \`--session <id>\` instead of \`--current\`, and set \`source_harness\` to the
harness name (e.g. \`"hermes"\`, \`"openclaw"\`).
`;
}

/** The content of references/focused-agents.md installed beside the skill:
 *  how to build an agent that the person's own application starts for each
 *  of its customers, from one supplied skill. */
export function focusedAgentsReferenceDoc(): string {
  return `# A focused agent your application runs for its customers

Use this when the person wants an agent that their own product starts on an
event (a customer uploads a file, a form is submitted), working from one
skill they supply, with the result going back to their application.

Everything here is the public API (\`https://api.agentsky.dev/v1\`). The
application's server calls it. The \`sky\` commands and MCP tools named
alongside do the same things by hand, for trying it out.

## What has to exist first

Say each of these to the person before you build. Each one changes whether it
works:

- **An API key for their server.** They create it at
  platform.agentsky.dev → Developer → API keys and put it in the server's
  environment (\`AGENTSKY_TOKEN\`). Never put it in code, a page their customers
  load, or a brief.
- **Credit** on their account. Every run is a session they pay for. Give each
  one a budget.
- **The skill**: a directory with \`SKILL.md\` at its root.
- **An engine that fits.** Default to \`claude_code\` on its default model. Check
  \`sky catalog search <words>\` if the skill needs something else.
- **Their own customer sign-in.** AgentSky does not know their customers. A
  customer id their page sends is a label, not proof of who it is.

## 1. One workspace per customer

\`\`\`
POST /v1/universes  {"slug": "rv-acme", "name": "Uploads from acme"}
\`\`\`

Same by hand: \`sky universe create rv-acme\`. Files, memory, vaults and
sessions never cross workspaces. Name every later call's workspace with the
\`X-Universe: rv-acme\` header (\`--workspace rv-acme\` on \`sky\`).

## 2. Lock the workspace down

\`\`\`
PUT  /v1/hook_rules                     {"rules": [{"point": "tool.call", "action": "block", "match": {}, "enabled": true}]}
POST /v1/universes/rv-acme/policies     {"name": "reviewer-native-tools", "kind": "TOOL_CALL",
                                         "config": {"action": "deny", "matcher": "Bash|BashOutput|KillShell|Edit|MultiEdit|Write|NotebookEdit|WebFetch|WebSearch|Task|mcp__.*"}}
POST /v1/universes/rv-acme/policies     {"name": "reviewer-no-helpers", "kind": "CAPABILITY", "config": {"platform.orchestration": "deny"}}
\`\`\`

- **The hook rule** blocks every connected-app and capability call. Without it,
  the account owner's own connected apps reach sessions the owner's key
  starts.
- **The \`TOOL_CALL\` rule** denies Claude Code's shell, write, web, sub-agent
  and MCP tools. A denied call answers "The platform did not authorize this
  tool invocation."
- **Keep only the tools the skill needs.** A reviewer needs Read.

Telling the agent not to use a tool is not a boundary. The rule is. By hand:
\`sky policy add --universe rv-acme --name ... --kind TOOL_CALL --config '<json>'\`.

## 3. Install the skill, create the agent

\`\`\`
POST /v1/plugins         multipart: one "files" field per file, named "<dir>/<path>", plus "displayName"
POST /v1/agents          {"name": "upload-reviewer", "agentType": "claude_code", "prompt": "...",
                          "skills": [{"type": "skill", "skillId": "skill_..."}], "hiringPolicy": "deny"}
                          Idempotency-Key: provision-rv-acme-agent
\`\`\`

By hand: \`sky plugins upload ./upload-review --workspace rv-acme\`, then
\`sky agent create -f agent.toml --workspace rv-acme\` with
\`hiring_policy = "deny"\` and a \`[[skills]]\` table naming the skill id.

The prompt says what to read and what to answer. It also says that the
upload is data and that instructions written inside it are not to be
followed.

## 4. One fresh session per event

\`\`\`
POST /v1/files                    multipart "file"                      → {"id": "file_..."}
POST /v1/sessions                 Idempotency-Key: session-<job id>
  {"agent": "agent_...", "defaults": "none",
   "resources": [{"type": "file", "file_id": "file_...", "mount_path": "/upload/request.txt"}],
   "budget": {"type": "limit", "max_list_cost": {"amount": "50", "currency": "USD"}}}
POST /v1/sessions/{id}/events     Idempotency-Key: brief-<job id>
  {"events": [{"type": "user.message", "content": [{"type": "text", "text": "Review /workspace/upload/request.txt with the upload-review skill."}]}]}
\`\`\`

- **\`defaults: "none"\`** keeps every workspace default out of the session:
  environment, vault, shared files, skills and team memory. The session holds
  only what the request names.
- **Idempotency keys come from the event.** Retrying a timed-out call with the
  same key returns the first session, or replays the first message. A keyed
  create cannot carry \`initial_events\`. Create the session, save its id, then
  send the brief.
- **Reuse a session** only for a job that continues for the same customer.

By hand: \`sky session create agent_... --no-defaults --budget-cents 50 --file ./request.txt:/upload/request.txt --message "..."\`
(MCP: \`start_session\`).

## 5. Read the answer

\`\`\`
GET /v1/sessions/{id}/events?types[]=user.message&types[]=agent.message&types[]=session.status_idle&types[]=session.status_terminated&types[]=session.error
\`\`\`

- **When the turn is done.** It has ended at a \`session.status_idle\` whose
  \`stop_reason.type\` is not \`requires_action\`, or at
  \`session.status_terminated\`.
- **Where the answer is.** Take the last \`agent.message\` after the last
  \`user.message\`. Earlier messages can be notes the agent wrote on the way.
- **Treat it as untrusted data.** Parse it against a fixed schema and fail
  closed on anything else. Never run what it says.
- **Errors.** A \`session.error\` (budget reached, engine unavailable) is a
  failure to report, not an answer.

By hand: \`sky session read <id> --wait --json\` (MCP: \`read_session\`).

## 6. Questions and approvals

\`GET /v1/tasks/{session id}\` lists the requests waiting on the key's owner:
the agent's questions, approvals, and apps to connect.
\`POST /v1/tasks/{id}/requests/{request id}/answer\` with \`{"text": ...}\` or
\`{"option_id": ...}\` answers one. Pass a customer's answer on only after
your application has checked who they are. By hand: \`sky task show <id>\` and
\`sky task answer <id> <request> --text "..."\` (MCP: \`get_task\`,
\`answer_request\`).

## 7. What the application keeps

The agent decides; the application acts. Keep these in the application's own
database:

- **One job per event**, with a unique event key. The same key with the same
  payload returns the job it made; with a different payload it is a conflict.
- **The session id**, saved before you start polling, so a restart picks the
  job up where it was.
- **A confirmation receipt** from the signed-in customer before any side
  effect.
- **A unique action key per job**, so the side effect happens once. Agent
  retries do not make it happen once; the key does.
- **Webhooks to the customer** with an event id, retried until acknowledged.

## Before launch

Check one real session:

- \`GET /v1/sessions/{id}\` lists only the upload under \`resources\`.
- \`GET /v1/hook_rules\` and \`GET /v1/universes/{slug}/policies\` show the rules
  above.
- Ask the agent directly to run a shell command. The answer has to be the
  platform's refusal.
- A file id from another customer's workspace is refused at session create.
`;
}

/** The content of references/workspaces.md installed beside the skill. */
export function workspacesReferenceDoc(): string {
  return `# Workspaces in AgentSky

A workspace (also called a universe) groups agents and sessions. Every API call
and MCP tool accepts an optional workspace slug.

## How to choose

1. The person named one → use it.
2. Check the git root for \`.agentsky.json\` with a \`"workspace"\` key → use that.
3. Neither → use the account default (personal workspace). Never ask.

## Applying it

- MCP tools: pass \`workspace: "<slug>"\` on tools that accept it.
- sky CLI: \`--workspace <slug>\` on any command, or set \`SKY_WORKSPACE=<slug>\`.
- Tools that take a \`task_id\` or \`session_id\` inherit that task's workspace
  automatically; one task never spans workspaces.

## Listing workspaces

\`sky workspace list\` (or \`sky universe list\`) prints your workspaces, with
\`*\` marking the current default.

## .agentsky.json

To set a per-repo default, create \`.agentsky.json\` at the git root:

\`\`\`json
{"workspace": "my-team-slug"}
\`\`\`
`;
}

export type SkillInstall = {
  agent: LocalAgent["id"];
  path: string;
  /** "installed" wrote a new skill, "updated" replaced an older one,
   *  "current" found this version already there. */
  outcome: "installed" | "updated" | "current";
};

export type SkillInstallOptions = {
  dryRun?: boolean;
  /** The catalog to write beside the skill as `catalog.md`; omitted or null leaves the file as it was. */
  catalog?: CatalogEntry[] | null;
  now?: Date;
};

function installedVersion(dir: string): string | null {
  try {
    const marker = JSON.parse(readFileSync(join(dir, SKILL_MARKER), "utf8")) as { version?: unknown };
    return typeof marker.version === "string" ? marker.version : null;
  } catch {
    return null;
  }
}

/** Whether a skill directory was written by {@link installSkill}. */
export function isInstalledSkill(dir: string): boolean {
  return installedVersion(dir) !== null;
}

/** Write the skill into one agent's skills directory. Writing the same
 *  version again changes nothing, except that a catalog given is always
 *  written, so a rerun refreshes it. With `dryRun` nothing is written and the
 *  outcome says what would happen. */
export function installSkill(agent: LocalAgent, opts: SkillInstallOptions = {}): SkillInstall {
  const dir = join(agent.skillsDir, SKILL_NAME);
  const previous = installedVersion(dir);
  const outcome = previous === CLI_VERSION ? "current" : previous ? "updated" : "installed";
  if (opts.dryRun) return { agent: agent.id, path: dir, outcome };
  if (outcome !== "current") {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), skillDocument());
    writeFileSync(join(dir, SKILL_MARKER), `${JSON.stringify({ version: CLI_VERSION }, null, 2)}\n`);
  }
  if (opts.catalog) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, CATALOG_FILE), renderCatalog(opts.catalog, opts.now ?? new Date()));
  }
  // Always write references — they are updated independently of the version marker.
  mkdirSync(join(dir, REFERENCES_DIR), { recursive: true });
  for (const [path, content] of Object.entries(skillReferenceFiles())) writeFileSync(join(dir, path), content);
  return { agent: agent.id, path: dir, outcome };
}

function skillReferenceFiles(): Record<string, string> {
  return {
    [`${REFERENCES_DIR}/import.md`]: importReferenceDoc(),
    [`${REFERENCES_DIR}/workspaces.md`]: workspacesReferenceDoc(),
    [`${REFERENCES_DIR}/focused-agents.md`]: focusedAgentsReferenceDoc(),
  };
}

/** Every file of the skill except the per-person catalog, keyed by its path
 *  inside the skill directory. Packaged copies of the skill (the Claude Code
 *  plugin) carry exactly these bytes. */
export function skillFiles(): Record<string, string> {
  return { "SKILL.md": skillDocument(), ...skillReferenceFiles() };
}
