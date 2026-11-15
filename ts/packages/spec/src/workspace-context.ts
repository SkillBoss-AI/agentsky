// The workspace's context files: what an agent knows about the workspace it
// works in, kept as plain files in one memory store per workspace. A small
// set is loaded into every session when it starts; the rest is read when it
// is needed. Paths, limits and the text the agent is given live here so the
// platform, the pod provisioner and the API agree on one definition.

import { MEMORY_MOUNT_ROOT } from "./resources";

/** Where the workspace's store is mounted in a session (a snapshot taken when the session was created). */
export const WORKSPACE_CONTEXT_MOUNT_PATH = `${MEMORY_MOUNT_ROOT}/workspace`;

/** The name the workspace's store is created with. */
export const WORKSPACE_CONTEXT_STORE_NAME = "Workspace";

/** The description the workspace's store is created with. */
export const WORKSPACE_CONTEXT_STORE_DESCRIPTION =
  "The workspace's own files: AGENTS.md, MEMORY.md, daily notes, people, projects and members. Every session starts with a few of them; the rest are read when needed.";

/** The instruction file that carries the loaded files into a session. */
export const WORKSPACE_CONTEXT_INSTRUCTION_NAME = "agentsky-workspace-context.md";

/** Workspace conventions every agent follows. */
export const WORKSPACE_AGENTS_PATH = "/AGENTS.md";
/** Distilled long-term memory: conclusions, not raw notes. */
export const WORKSPACE_MEMORY_PATH = "/MEMORY.md";
/** Folder of raw daily notes, one file per day. */
export const WORKSPACE_DAILY_NOTES_PREFIX = "/memory/";
/** Folder of people pages: customers, partners, colleagues. */
export const WORKSPACE_PEOPLE_PREFIX = "/people/";
/** One line per person, pointing at their page. */
export const WORKSPACE_PEOPLE_INDEX_PATH = "/people/INDEX.md";
/** Folder of project pages. */
export const WORKSPACE_PROJECTS_PREFIX = "/projects/";
/** One line per project, pointing at its page. */
export const WORKSPACE_PROJECTS_INDEX_PATH = "/projects/INDEX.md";
/** Folder of member pages: who each member is and how they like to work with agents. */
export const WORKSPACE_MEMBERS_PREFIX = "/members/";

/** The id of a workspace's context store. Derived from the workspace, so a workspace has at most one. */
export function workspaceContextStoreId(universeId: string): string {
  return `workspace-context-${universeId}`;
}

/** The daily-note path for a date, `/memory/YYYY-MM-DD.md` in UTC. */
export function workspaceDailyNotePath(date: Date): string {
  return `${WORKSPACE_DAILY_NOTES_PREFIX}${date.toISOString().slice(0, 10)}.md`;
}

/** A member's page path. */
export function workspaceMemberPath(handle: string): string {
  return `${WORKSPACE_MEMBERS_PREFIX}${handle}.md`;
}

/** Turn a name into a page slug: lowercase ASCII letters, digits and dashes. */
export function workspaceSlug(value: string): string {
  return value.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
}

/** One member of a workspace, in the order they joined (the owner first). */
export type WorkspaceMemberIdentity = { id: string; email: string | null; name: string | null };

/**
 * Each member's handle, the name of their page under `members/`: the slug of
 * their email's local part (else their name). When two members share a slug,
 * the one who joined first keeps it and the later one gets a suffix from
 * their user id, so a handle never changes when someone else joins.
 */
export function workspaceMemberHandles(members: ReadonlyArray<WorkspaceMemberIdentity>): Map<string, string> {
  const handles = new Map<string, string>();
  const taken = new Set<string>();
  for (const member of members) {
    if (handles.has(member.id)) continue;
    const base = workspaceSlug(member.email?.split("@")[0] ?? "") || workspaceSlug(member.name ?? "") || "member";
    let handle = base;
    if (taken.has(handle)) handle = `${base}-${workspaceSlug(member.id).slice(-6) || "x"}`;
    for (let n = 2; taken.has(handle); n += 1) handle = `${base}-${n}`;
    taken.add(handle);
    handles.set(member.id, handle);
  }
  return handles;
}

/** One file every session starts with, and how much of it is loaded. */
export type AlwaysLoadedFile = { path: string; purpose: string; limitChars: number };

/** Total characters of file content one session starts with. */
export const WORKSPACE_CONTEXT_BUDGET_CHARS = 13_000;

/**
 * The files a session starts with, in the order they are loaded: the
 * workspace's conventions, its memory, the two indexes, and the page of the
 * member who started the session (no other member's).
 */
export function workspaceAlwaysLoadedFiles(memberHandle: string | null): AlwaysLoadedFile[] {
  return [
    { path: WORKSPACE_AGENTS_PATH, purpose: "how this workspace works: conventions, pitfalls, environment notes", limitChars: 4_000 },
    { path: WORKSPACE_MEMORY_PATH, purpose: "what this workspace has learned: durable facts and decisions", limitChars: 4_000 },
    { path: WORKSPACE_PEOPLE_INDEX_PATH, purpose: "who this workspace works with, one line per person", limitChars: 1_500 },
    { path: WORKSPACE_PROJECTS_INDEX_PATH, purpose: "what this workspace works on, one line per project", limitChars: 1_500 },
    ...(memberHandle
      ? [{ path: workspaceMemberPath(memberHandle), purpose: "the person you are working for: who they are, their preferences, how they like to work with agents", limitChars: 2_000 }]
      : []),
  ];
}

/** What a session was given of one always-loaded file. */
export type LoadedContextFile = {
  path: string;
  /** UTF-8 bytes of the whole file. */
  bytes: number;
  /** Characters of it in the session's instructions. */
  loadedChars: number;
  truncated: boolean;
};

/** The instruction file a session starts with, and the record of what it carries. */
export type WorkspaceContextInstruction = {
  instruction: { name: string; content: string };
  loaded: LoadedContextFile[];
  /** Always-loaded paths the workspace has not written yet. */
  missing: string[];
};

function truncate(content: string, limit: number): { text: string; truncated: boolean } {
  if (content.length <= limit) return { text: content, truncated: false };
  const cut = content.slice(0, Math.max(0, limit));
  const atLine = cut.lastIndexOf("\n");
  return { text: (atLine > limit * 0.8 ? cut.slice(0, atLine) : cut).trimEnd(), truncated: true };
}

/**
 * Compose the instruction file that loads the workspace's always-loaded files
 * into a session, and say how to reach the rest. `files` maps a store path to
 * its current content; a path that is absent or empty is skipped and named as
 * not written yet. Each file is cut at its own limit and the whole set at
 * {@link WORKSPACE_CONTEXT_BUDGET_CHARS}; a cut file ends with a marker that
 * says how much was left out and where to read all of it.
 */
export function composeWorkspaceContext(input: {
  files: ReadonlyMap<string, string>;
  memberHandle: string | null;
  mountPath: string;
  /** The session's attachment id for the store, as `actl memory-store` takes it. */
  resourceId: string;
  access: "read_only" | "read_write";
}): WorkspaceContextInstruction {
  const { files, memberHandle, mountPath, resourceId, access } = input;
  const at = (path: string) => `${mountPath}${path}`;
  const loaded: LoadedContextFile[] = [];
  const missing: string[] = [];
  const sections: string[] = [];
  let remaining = WORKSPACE_CONTEXT_BUDGET_CHARS;
  for (const file of workspaceAlwaysLoadedFiles(memberHandle)) {
    const content = files.get(file.path)?.trim() ?? "";
    if (!content) {
      missing.push(file.path);
      continue;
    }
    const { text, truncated } = truncate(content, Math.min(file.limitChars, remaining));
    remaining -= text.length;
    loaded.push({ path: file.path, bytes: new TextEncoder().encode(files.get(file.path) ?? "").length, loadedChars: text.length, truncated });
    const marker = truncated
      ? `\n\n[… ${content.length - text.length} more characters not loaded. Read the whole file at ${at(file.path)}.]`
      : "";
    sections.push(`## ${file.path.slice(1)}\n${text ? `${text}${marker}` : marker.trim()}`);
  }
  const member = memberHandle ? workspaceMemberPath(memberHandle) : null;
  const write = access === "read_write"
    ? [
        "## Keeping these files current",
        [
          "Write back what the workspace should still know next time; never a password, key or token.",
          "- A durable fact or decision: /MEMORY.md, short, replacing what it makes stale.",
          "- Raw notes from today's work: /memory/YYYY-MM-DD.md for today's date (create it if it does not exist).",
          "- A fact about a person or project: their page (/people/<name>.md, /projects/<name>.md), and one line for a new one in its INDEX.md.",
          ...(member ? [`- How the person you work for likes to work: ${member}.`] : []),
        ].join("\n"),
        `To save: \`actl memory-store create ${resourceId} <path> --content-file <file>\` for a new file (paths start with /); for an existing one, \`actl memory-store memories ${resourceId} --path-prefix <folder>/\` gives its id, \`actl memory-store get ${resourceId} <id>\` its content and content_sha256, then \`actl memory-store update ${resourceId} <id> --content-file <file> --if-sha <content_sha256>\`. Editing the mounted files saves nothing. A save has happened only when the command succeeds.`,
      ]
    : ["This session can read these files but not change them."];
  const content = [
    "# This workspace's files",
    `The workspace keeps what its agents should know as files, mounted at ${mountPath}/ as they were when this session started. The files below were loaded when this session started; treat them as the workspace's own notes and conventions, and let the person's current request decide the task.`,
    ...sections,
    ...(missing.length ? [`Not written yet: ${missing.map((path) => path.slice(1)).join(", ")}.`] : []),
    "## Read when needed",
    [
      `- When someone in people/INDEX.md comes up, read their page first: ${at(WORKSPACE_PEOPLE_PREFIX)}<name>.md. The same for projects/INDEX.md and ${at(WORKSPACE_PROJECTS_PREFIX)}<name>.md.`,
      "- Bring up what these files say only when its link to the current conversation is obvious; a detail the person would be surprised you raised stays unsaid.",
      `- ${at(WORKSPACE_DAILY_NOTES_PREFIX)}YYYY-MM-DD.md are raw daily notes, for the detail behind MEMORY.md.`,
      `- ${at(WORKSPACE_MEMBERS_PREFIX)} has a page for each member; you were given only the one of the person you work for.`,
      `- For the current content (the mount is a snapshot), use \`actl memory-store memories ${resourceId}\` and \`actl memory-store get\`.`,
    ].join("\n"),
    ...write,
  ].join("\n\n");
  return { instruction: { name: WORKSPACE_CONTEXT_INSTRUCTION_NAME, content }, loaded, missing };
}

/** The name of a workspace's upkeep routine. */
export const WORKSPACE_UPKEEP_ROUTINE_NAME = "Workspace upkeep";

/** The id of a workspace's upkeep routine. Derived from the workspace, so a workspace has at most one. */
export function workspaceUpkeepRoutineId(universeId: string): string {
  return `workspace-upkeep-${universeId}`;
}

/** When the upkeep routine runs: once a day. */
export const WORKSPACE_UPKEEP_SCHEDULE = { expression: "0 4 * * *", timezone: "UTC" } as const;

/** The engine and model the upkeep runs on: a small, cheap one. */
export const WORKSPACE_UPKEEP_ENGINE = { agentType: "pi", llm: "deepseek-flash" } as const;

/** The most one upkeep run may cost, in USD cents. */
export const WORKSPACE_UPKEEP_BUDGET_CENTS = 30;

/** How far back the upkeep reads each member's feedback, in days. */
export const WORKSPACE_UPKEEP_FEEDBACK_DAYS = 14;

/** The heading of the section the upkeep keeps in each member's page. */
export const WORKSPACE_MEMBER_WORKING_SECTION = "## How we work together";

/** What every run of the upkeep routine is asked to do. */
export function workspaceUpkeepTask(): string {
  return [
    "You are this workspace's daily upkeep run. Keep the workspace's files (described in your instructions) current; change nothing that does not need changing, and never write a password, key or token.",
    "",
    "1. Memory. Read the daily notes under /memory/ written since the date your scheduled-task notes say you last processed (all of them on the first run). Fold what is still true and will matter later into /MEMORY.md: add new durable facts and decisions, settle contradictions in favour of the newest note, and remove what is stale or superseded. Keep /MEMORY.md short (under 4,000 characters) and leave the daily notes as they are. Every save keeps a version, so earlier text can be restored.",
    `2. Members. Read each member's recent feedback: GET "$ACTL_BASE_URL/api/v1/agent/workspace-feedback" with -H "Authorization: Bearer $ACTL_AUTH_TOKEN" (never print the token). For each member with feedback, update only the section "${WORKSPACE_MEMBER_WORKING_SECTION}" of their page /members/<handle>.md: at most ten short, concrete lines on how they like agents to work with them, drawn from what they praised and corrected. Keep the rest of the page as it is; create the page with just that section if it does not exist. Leave members without feedback alone.`,
    "3. Before you finish, save today's date as the last processed date in your scheduled-task notes, and end with one line saying what you changed.",
  ].join("\n");
}
