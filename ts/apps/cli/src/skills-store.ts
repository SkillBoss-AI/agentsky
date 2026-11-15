// The workspace's skill store (`/skills`) and a task's open requests
// (`/tasks/{id}`): the CLI side of what the MCP tools get_task and
// answer_request do.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { api, ApiError } from "./api.js";

export type StoredSkill = { id: string; displayName: string | null; latestRevisionId: string | null; createdAt: string };

/** Every file of a skill directory, named `<dir name>/<path>` so `SKILL.md` sits at the root of one top directory. */
export function skillBundle(dir: string): { path: string; bytes: Uint8Array }[] {
  const root = resolve(dir);
  const top = basename(root);
  const files: { path: string; bytes: Uint8Array }[] = [];
  const walk = (path: string) => {
    for (const name of readdirSync(path).sort()) {
      const full = join(path, name);
      if (statSync(full).isDirectory()) walk(full);
      else files.push({ path: `${top}/${relative(root, full)}`, bytes: readFileSync(full) });
    }
  };
  walk(root);
  if (!files.some((file) => file.path === `${top}/SKILL.md`)) throw new Error(`${dir}: no SKILL.md at its root`);
  return files;
}

export type TaskRequest = {
  id: string;
  session_id: string;
  kind: string;
  subject: string | null;
  question: string;
  options: { id: string; label: string }[];
  allow_free_text: boolean;
  input?: { type: "files"; multiple?: boolean };
  expected_question?: Record<string, unknown>;
};

export type TaskSummary = {
  id: string;
  status?: string;
  sessions?: { id: string; role: string; status?: string }[];
  requests: TaskRequest[];
};

export async function getTask(task: string): Promise<TaskSummary> {
  return (await api<{ task: TaskSummary }>("GET", `/tasks/${encodeURIComponent(task)}`)).task;
}

/** The answer body for an open request: an option's id when one matches, free text otherwise. */
export function answerBody(answer: { option?: string; text?: string; fileIds?: string[]; expectedQuestion?: Record<string, unknown>; note?: string }): Record<string, unknown> {
  if ([answer.option, answer.text, answer.fileIds].filter(value => Array.isArray(value) ? value.length > 0 : Boolean(value)).length !== 1) throw new Error("give exactly one of --option, --text or --file-ids");
  if (answer.fileIds && (!answer.fileIds.length || answer.fileIds.length > 20 || answer.fileIds.some(id => !/^file_[A-Za-z0-9_-]+$/.test(id)))) throw new Error("give 1-20 uploaded file IDs");
  if (answer.fileIds && !answer.expectedQuestion) throw new Error("file answers require the question from get_task");
  return { ...(answer.fileIds ? { file_ids: answer.fileIds, expected_question: answer.expectedQuestion } : answer.option ? { option_id: answer.option } : { text: answer.text! }), ...(answer.note ? { note: answer.note } : {}) };
}

export async function answerRequest(task: string, request: string, answer: { option?: string; text?: string; fileIds?: string[]; expectedQuestion?: Record<string, unknown>; note?: string }): Promise<unknown> {
  if (answer.fileIds && !answer.expectedQuestion) {
    const current = (await getTask(task)).requests.find(candidate => candidate.id === request);
    answer = { ...answer, expectedQuestion: current?.expected_question };
  }
  return api("POST", `/tasks/${encodeURIComponent(task)}/requests/${encodeURIComponent(request)}/answer`, answerBody(answer));
}

/** One open request as a line or two of text. */
export function renderRequest(request: TaskRequest): string {
  const options = request.options.length ? `\n    options: ${request.options.map((option) => `${option.id} (${option.label})`).join(", ")}` : "";
  return `${request.id}  ${request.kind}  from ${request.session_id}\n    ${request.question}${options}${request.input?.type === "files" ? `\n    attach ${request.input.multiple ? "files" : "one file"} with --file-ids` : ""}`;
}


export type SkillUsageStat = { name: string; views: number; misses: number; uses?: number; lastSeen: string };
export type SkillUsageSummary = {
  skills: SkillUsageStat[];
  topMissed: Array<{ name: string; misses: number }>;
};

export async function getSkillUsage(since?: string): Promise<SkillUsageSummary> {
  const qs = since ? `?since=${encodeURIComponent(since)}` : "";
  return api<SkillUsageSummary>("GET", `/skills/usage${qs}`);
}

type SkillRef = { type: "skill"; skillId: string; version?: string } | { type: "github"; url: string; ref?: string; tokenSecretRef?: string };

/** The agent's skills with `skillId` added (attach) or removed (detach). Null when that changes nothing. */
export function nextSkills(current: SkillRef[], skillId: string, verb: "attach" | "detach"): SkillRef[] | null {
  const has = current.some((ref) => ref.type === "skill" && ref.skillId === skillId);
  if (verb === "attach") return has ? null : [...current, { type: "skill", skillId, version: "latest" }];
  return has ? current.filter((ref) => !(ref.type === "skill" && ref.skillId === skillId)) : null;
}

/** Attach a stored skill to an agent, or detach it: the agent's whole `skills` list is
 *  re-sent with that one change, at the version just read (409 if it moved meanwhile). */
export async function setAgentSkill(agentId: string, skillId: string, verb: "attach" | "detach"): Promise<"changed" | "unchanged"> {
  const path = `/agents/${encodeURIComponent(agentId)}`;
  const { agent } = await api<{ agent: { skills?: SkillRef[]; version: number } }>("GET", path);
  const skills = nextSkills(agent.skills ?? [], skillId, verb);
  if (!skills) return "unchanged";
  await api("PATCH", path, { skills, expectedVersion: agent.version });
  return "changed";
}
