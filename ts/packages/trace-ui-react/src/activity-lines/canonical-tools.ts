/**
 * Canonical tool name table — single source of truth for tool identity.
 *
 * The activity-lines renderers derive their tool-name normalization from this
 * table. The asteroids/guild rendering layers keep their existing app-local
 * normalizers in this PR; toCanonicalApp() is the compatibility-preserving
 * entry point for a future migration. Within this package, the
 * derived-vs-declared test in __tests__/derived-vs-declared.test.ts fails if
 * any renderer claims a name not in this table, or if any declared name has no
 * renderer.
 *
 * Dynamic detection (shell tools identified by command pattern, apply_patch
 * identified by patch content) belongs to the caller's pre-processing step,
 * never to this table. That step runs first and returns a canonical name
 * directly (e.g. "terminal", "edit") before toCanonical() is consulted.
 *
 * Key stability: a canonical name never changes meaning once published.
 * Extend by adding new entries; keep old names for compatibility.
 */

/**
 * Static mapping from canonical tool name to its raw aliases (all lowercase).
 *
 * Each key is a canonical name used by the activity-lines renderers. The ten
 * categories below mirror the aliases historically recognized by
 * normalizeToolRenderName / normalizeToolName, but those app functions do not
 * import this table in this PR. Each value list contains every raw tool-name
 * string that maps to that canonical name. If a name is not in any list it
 * falls through to the raw (lowercased, underscore-normalised) name.
 *
 * Harness-vocabulary aliases: "task" is claude_code's and opencode's
 * delegate/subagent tool; "command" is the codex runtime's fallback tool
 * name for shell events carrying no command line; "execute" and "fetch"
 * are ACP tool-call kinds that kimi_code's runtime surfaces when a
 * tool-call title is absent (py/agent/kimi_code runtime, ACP kind
 * vocabulary).
 */
export const CANONICAL_TOOL_ALIASES: Readonly<Record<string, readonly string[]>> = {
  read: ["read", "read_file", "readfile", "read_many_files"],
  write: ["write", "write_file", "writefile", "create_file", "save_file"],
  edit: ["edit", "multiedit", "str_replace", "replace", "apply_patch", "patch"],
  search: ["grep", "glob", "search", "search_files", "searchfiles", "file_search"],
  web_search: ["websearch", "web_search", "google_web_search"],
  web_fetch: ["webfetch", "web_fetch", "fetch"],
  terminal: [
    "bash",
    "terminal",
    "exec_command",
    "shell",
    "execute_command",
    "process",
    "run_shell_command",
    "command",
    "execute",
  ],
  delegate: ["agent", "delegate", "delegate_task", "task", "spawn_agent"],
  skill: ["skill", "skill_view"],
  todo: ["todo", "todo_write", "todowrite", "todo_update", "todoupdate", "update_plan"],
} as const;

/**
 * Edit aliases whose diff rendering is detected by inspecting argument content
 * (the apply_patch / codex patch envelope — "*** Begin Patch …*** End Patch")
 * rather than by static tool name.
 *
 * Aliases listed here are legitimately absent from {@link DIFF_RENDERABLE_NAMES}
 * and are excluded from the static-name coverage gate in renderer-coverage tests.
 * The gate self-verifies this declaration: every alias listed here must return a
 * non-null diff when called with a well-formed patch envelope.
 *
 * This set must be updated whenever a new alias is added to
 * {@link CANONICAL_TOOL_ALIASES}.edit whose rendering relies on content scanning
 * rather than static name matching.
 */
export const CONTENT_DETECTED_EDIT_ALIASES: ReadonlySet<string> = new Set([
  "apply_patch",
  "patch",
]);

/**
 * Flat lookup map: lowercase alias → canonical name.
 *
 * Built once from CANONICAL_TOOL_ALIASES. Keys are already lowercased;
 * toCanonical() normalises the incoming string before querying.
 */
export const TOOL_LOOKUP: ReadonlyMap<string, string> = new Map(
  Object.entries(CANONICAL_TOOL_ALIASES).flatMap(([canonical, aliases]) =>
    aliases.map((alias): [string, string] => [alias, canonical]),
  ),
);

/**
 * Map a raw tool name to its canonical form using the static table.
 *
 * Returns the canonical name when the tool is in the table, or the
 * lowercased, underscore-normalised name when it is not (never empty).
 *
 * This function handles only static string-to-string mappings. Dynamic
 * detection (shell command patterns, apply_patch content scanning) must be
 * applied by the caller BEFORE this function, as it requires the tool input
 * args which this table-lookup does not have access to.
 *
 * @param name Raw tool name from the event stream.
 */
export function toCanonical(name: string): string {
  if (typeof name !== "string" || name.length === 0) return "tool";
  const normalized = name.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return (TOOL_LOOKUP.get(normalized) ?? normalized) || "tool";
}

/**
 * App-layer variant of toCanonical().
 *
 * Now equivalent to toCanonical(): the seven tyny-specific categories
 * (task, doc, email, git, metric, browse, comment) that previously required
 * an exclusion guard have been removed from CANONICAL_TOOL_ALIASES.
 * toCanonicalApp() is retained as a stable export for callers that already
 * reference it; app normalizers that migrate to this helper will see the
 * same behavior as toCanonical() for all currently declared aliases.
 *
 * @param name Raw tool name from the event stream.
 */
export function toCanonicalApp(name: string): string {
  return toCanonical(name);
}
