import { redactCommandSecrets } from "./tool-summary-helpers";

const BROWSER_NAME = /^browser[_-]/i;

export function firstString(input: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export function traceObject(name: string, input: Record<string, unknown> = {}): string {
  return redactCommandSecrets(rawTraceObject(name, input));
}

function rawTraceObject(name: string, input: Record<string, unknown> = {}): string {
  if (BROWSER_NAME.test(name)) {
    return (
      firstString(input, ["url", "element", "selector", "filename", "path", "file_path", "text"]) ||
      firstDisplaySafeString(input)
    );
  }
  switch (name.toLowerCase()) {
    case "todo":
    case "askuserquestion":
    case "exitplanmode":
      return "";
    case "terminal":
      return firstString(input, ["command", "cmd", "script"]);
    case "read":
    case "write":
    case "edit":
      return firstString(input, ["path", "file_path", "filePath", "file"]);
    case "notebookedit":
      return firstString(input, ["notebook_path", "path", "file_path"]);
    case "web_fetch":
      return firstString(input, ["url"]);
    case "web_search": {
      const query = firstString(input, ["query", "q"]);
      return query ? `"${query}"` : "";
    }
    case "search":
    case "glob":
    case "grep":
      return firstString(input, ["pattern", "query", "q", "glob"]);
    case "delegate":
      return firstString(input, ["description", "task"]);
    case "skill":
      return firstString(input, ["skill"]) || firstDisplaySafeString(input);
    case "bashoutput":
      return firstString(input, ["bash_id", "shell_id", "id", "command", "cmd"]);
    case "killshell":
      return firstString(input, ["shell_id", "bash_id", "id", "command", "cmd"]);
    case "toolsearch":
      return firstString(input, ["query", "q"]) || firstDisplaySafeString(input);
    default:
      return firstDisplaySafeString(input);
  }
}

const DISPLAY_SAFE_OBJECT_KEYS = [
  "command",
  "cmd",
  "script",
  "path",
  "file_path",
  "filePath",
  "file",
  "notebook_path",
  "filename",
  "url",
  "query",
  "q",
  "pattern",
  "glob",
  "description",
  "task",
  "skill",
  "bash_id",
  "shell_id",
  "id",
  "element",
  "selector",
] as const;

function firstDisplaySafeString(input: Record<string, unknown>): string {
  return firstString(input, [...DISPLAY_SAFE_OBJECT_KEYS]);
}
