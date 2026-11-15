import { LIST_SEPARATOR, t } from "./i18n.mjs";
import { changedFiles, toolFamily, toolSentence } from "./thread.mjs";
import { inflectDescription, workRunTitle } from "./web-work-summary.mjs";

export { inflectDescription };

const describedAs = (step) => (toolFamily(step.name, step.args) === "terminal" && typeof step.args?.description === "string" ? step.args.description.trim() : "");

/** One finished step in a sentence: what its call said it was for, or else what it ran. */
export function stepLine(step) {
  const described = describedAs(step);
  return described ? inflectDescription(described, "past") : toolSentence(step);
}

/** What a run is doing now, for its one live line. */
export function liveLine(step) {
  const described = describedAs(step);
  return described ? inflectDescription(described, "ongoing") : toolSentence(step);
}

const pathOf = (step) => ["file_path", "path", "filePath", "file", "filename"].map((key) => step.args?.[key]).find((value) => typeof value === "string" && value);

/** A finished run in one line. One step is that step's own sentence; more are counted by what they did. */
export function workTitle(tools) {
  if (tools.length === 1) return stepLine(tools[0]);
  return workRunTitle(tools.map((tool) => ({ family: toolFamily(tool.name, tool.args), rawName: tool.name, path: pathOf(tool) })), t, LIST_SEPARATOR);
}

/** The lines a run added and removed across every file it changed. */
export function workDiffStat(tools) {
  return changedFiles(tools).reduce((sum, file) => ({ added: sum.added + file.added, removed: sum.removed + file.removed }), { added: 0, removed: 0 });
}

/** Whether the last row is a run with tool calls, which then carries the conversation's working status itself. */
export function workCarriesStatus(rows) {
  const row = rows.at(-1);
  return row?.kind === "work" && !row.stopped && row.items.some((item) => item.kind === "tool");
}
