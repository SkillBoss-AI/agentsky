// agent.toml (RFC-0036 §7.6): a CLI-side convenience, optional at every
// layer. Parsed and validated client-side with the same @agent/spec zod
// schemas the server uses; `file =` / `prompt_file =` references are inlined
// here — the file never crosses the wire.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parse as parseToml } from "smol-toml";
import { z } from "zod";
import {
  AGENT_TYPES,
  REASONING_EFFORT_VALUES,
  capabilitiesSchema,
  customDataSchema,
  defaultLlm,
  instructionFileSchema,
  isModelEffortSupported,
  reasoningEffortDocLine,
  githubSkillRefSchema,
  skillRefSchema,
  storeSkillRefSchema,
  type ReasoningEffort,
} from "@agent/spec";

const fileInstructionSchema = z.strictObject({
  name: z.string(),
  content: z.string().optional(),
  file: z.string().optional(),
});

const agentFileSchema = z.strictObject({
  name: z.string().min(1),
  id: z.string().optional(), // stamped by launch/deploy; identifies the live agent
  slug: z.string().optional(), // pre-RFC-0079 stamp; ignored (agents are id-addressed)
  description: z.string().optional(),
  type: z.enum(AGENT_TYPES).optional(),
  llm: z.string().optional(),
  reasoning_effort: z.enum(REASONING_EFFORT_VALUES).optional(),
  capabilities: capabilitiesSchema.removeDefault().optional(), // omitted = leave the agent's as they are
  prompt: z.string().optional(),
  prompt_file: z.string().optional(),
  instructions: z.array(fileInstructionSchema).optional(),
  skills: z.array(z.discriminatedUnion("type", [storeSkillRefSchema.strict(), githubSkillRefSchema.strict()])).optional(),
  customData: z.array(customDataSchema.strict()).optional(),
  /** "deny" makes the agent work alone: its sessions may not hire helpers. */
  hiring_policy: z.enum(["allow", "deny"]).optional(),
  /** The environment its sessions boot in when they name none. */
  environment: z.string().min(1).optional(),
  /** Advanced machine shape (create-only): 1|2|4|8 vCPUs, 256MB-step memory. */
  vcpus: z.number().int().optional(),
  memory_mb: z.number().int().optional(),
});

export type AgentFile = z.infer<typeof agentFileSchema>;

export type ResolvedAgentSpec = {
  name: string;
  description?: string;
  agentType?: (typeof AGENT_TYPES)[number];
  llm?: string;
  reasoningEffort?: ReasoningEffort;
  prompt?: string;
  displayName?: string;
  capabilities?: z.infer<typeof capabilitiesSchema>;
  instructions?: z.infer<typeof instructionFileSchema>[];
  skills?: z.infer<typeof skillRefSchema>[];
  customData?: z.infer<typeof customDataSchema>[];
  hiringPolicy?: "allow" | "deny";
  environmentId?: string;
  vcpus?: number;
  memoryMb?: number;
};

export function readAgentFile(path: string): { file: AgentFile; spec: ResolvedAgentSpec } {
  const raw = readFileSync(path, "utf8");
  const parsed = agentFileSchema.safeParse(parseToml(raw));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue?.code === "unrecognized_keys") {
      const where = issue.path.length ? ` in ${issue.path.join(".")}` : "";
      throw new Error(`${path}: unknown field${issue.keys.length === 1 ? "" : "s"}${where}: ${issue.keys.join(", ")} — agent.toml cannot apply ${issue.keys.length === 1 ? "it" : "them"}; remove or rename`);
    }
    throw new Error(`${path}: ${issue?.path.join(".") ?? ""} ${issue?.message ?? "invalid"}`);
  }
  const file = parsed.data;
  if (file.reasoning_effort && file.type && !isModelEffortSupported(file.type, file.llm ?? defaultLlm(file.type), file.reasoning_effort)) {
    throw new Error(
      `${path}: reasoning_effort '${file.reasoning_effort}' is not available for ${file.type} — ${reasoningEffortDocLine()}`,
    );
  }
  const base = dirname(resolve(path));
  const inline = (ref?: string, inlineContent?: string): string | undefined => {
    if (inlineContent !== undefined) return inlineContent;
    if (!ref) return undefined;
    return readFileSync(resolve(base, ref), "utf8");
  };

  const spec: ResolvedAgentSpec = {
    name: file.name,
    description: file.description,
    agentType: file.type,
    llm: file.llm,
    reasoningEffort: file.reasoning_effort,
    displayName: file.name,
    capabilities: file.capabilities,
    prompt: inline(file.prompt_file, file.prompt),
    instructions: file.instructions?.map((f) => {
      const content = inline(f.file, f.content);
      if (content === undefined) throw new Error(`instruction ${f.name}: content or file required`);
      return { name: f.name, content };
    }),
    skills: file.skills,
    customData: file.customData,
    hiringPolicy: file.hiring_policy,
    environmentId: file.environment,
    vcpus: file.vcpus,
    memoryMb: file.memory_mb,
  };
  return { file, spec };
}

/** Stamp the created agent's id back into the file (launch/deploy idempotency),
 *  editing only the top-level `id` line so the file's comments and layout
 *  survive. A pre-RFC-0079 `slug` stamp is dropped — it no longer addresses anything. */
export function stampId(path: string, id: string): void {
  writeFileSync(path, stampIdText(readFileSync(path, "utf8"), id));
}

/** `stampId` on the file's text: replace the top-level `id =` line, or insert
 *  one after `name =`. Lines inside a `[table]` or a multi-line string are left alone. */
export function stampIdText(text: string, id: string): string {
  const out: string[] = [];
  let topLevel = true;
  let openString: string | null = null;
  let stamped = false;
  let nameAt = -1;
  for (const line of text.split("\n")) {
    if (openString) {
      if (line.includes(openString)) openString = null;
      out.push(line);
      continue;
    }
    if (/^\s*\[/.test(line)) topLevel = false;
    if (topLevel && /^\s*(id|slug)\s*=/.test(line)) {
      if (/^\s*id\s*=/.test(line) && !stamped) {
        out.push(`id = ${JSON.stringify(id)}`);
        stamped = true;
      }
      continue;
    }
    if (topLevel && nameAt < 0 && /^\s*name\s*=/.test(line)) nameAt = out.length;
    const opener = /=\s*("""|''')/.exec(line);
    if (opener && !line.slice(opener.index + opener[0].length).includes(opener[1]!)) openString = opener[1]!;
    out.push(line);
  }
  if (!stamped) out.splice(nameAt + 1, 0, `id = ${JSON.stringify(id)}`);
  const next = out.join("\n");
  if ((parseToml(next) as { id?: unknown }).id !== id) throw new Error("could not stamp the agent id into the file");
  return next;
}

export function scaffoldAgentFile(path: string, name: string): void {
  if (existsSync(path)) throw new Error(`${path} already exists`);
  writeFileSync(
    path,
    `# agent.toml — everything the create wizard can set. Only \`name\` is required.
name = "${name}"
# type = "pi"                  # pi (default) | hermes | claude_code | codex | openclaw | pi | dsh | kimi_code | opencode
# llm = "deepseek-flash"       # must be compatible with type
# reasoning_effort = "high"    # per harness — ${reasoningEffortDocLine()}
# capabilities = []
# hiring_policy = "deny"       # its sessions work alone; "allow" (default) lets them hire helpers
# environment = "env_..."      # the environment its sessions boot in when they name none
# [[skills]]                   # a skill from \`sky plugins upload <dir>\`
# type = "skill"
# skillId = "skill_..."

prompt = """
You are ${name}, a helpful long-lived agent.
"""
`,
  );
}

/** Refuses a file `sky deploy` cannot fully re-apply: `vcpus` and `memory_mb`
 *  shape the first session at launch and are not settings of the agent. */
export function assertDeployable(path: string, file: AgentFile): void {
  const launchOnly = (["vcpus", "memory_mb"] as const).filter((key) => file[key] !== undefined);
  if (!launchOnly.length) return;
  throw new Error(
    `${path}: ${launchOnly.join(" and ")} only shape the first session at launch, so sky deploy cannot apply ${launchOnly.length === 1 ? "it" : "them"} to ${file.id}. ` +
      `Remove ${launchOnly.length === 1 ? "it" : "them"} from the file and give a new session its machine with \`sky session create <agent> --vcpus <n> --memory <mb>\`.`,
  );
}

/** An agent.toml as a spec-only create body (`sky agent create -f`): `vcpus` and `memory_mb` shape a session, so the
 *  create refuses them rather than dropping them, as the API refuses fields it does not take. */
export function specOnly(path: string, spec: ResolvedAgentSpec): ResolvedAgentSpec {
  const { vcpus, memoryMb, ...rest } = spec;
  if (vcpus !== undefined || memoryMb !== undefined) {
    throw new Error(`${path}: vcpus and memory_mb shape a session, not the agent — \`sky launch -f ${path}\` creates the agent with its first session on that machine`);
  }
  return rest;
}

/** The PATCH body `sky deploy` sends: every setting the file declares, so a
 *  changed `type`, `llm`, `description`, instruction file or custom data source
 *  reaches the agent. Settings the file leaves out are left as they are. */
export function deployPatch(spec: ResolvedAgentSpec): Record<string, unknown> {
  return {
    displayName: spec.displayName,
    ...(spec.description !== undefined ? { description: spec.description } : {}),
    ...(spec.instructions ? { instructions: spec.instructions } : {}),
    ...(spec.customData ? { customData: spec.customData } : {}),
    ...(spec.agentType ? { agentType: spec.agentType } : {}),
    ...(spec.llm ? { llm: spec.llm } : {}),
    ...(spec.capabilities ? { capabilities: spec.capabilities } : {}),
    ...(spec.reasoningEffort ? { reasoningEffort: spec.reasoningEffort } : {}),
    ...(spec.skills ? { skills: spec.skills } : {}),
    ...(spec.hiringPolicy ? { hiringPolicy: spec.hiringPolicy } : {}),
    ...(spec.environmentId ? { environmentId: spec.environmentId } : {}),
  };
}

type DeployedAgent = { agentType: string; llm: string; version: number };

/** What `sky deploy` says after re-applying the file: whether anything changed,
 *  and a refusal when the agent did not take the file's engine or model. */
export function deployReport(
  id: string,
  spec: ResolvedAgentSpec,
  before: DeployedAgent,
  after: DeployedAgent,
  promptChanged: boolean,
): string[] {
  if (spec.agentType && after.agentType !== spec.agentType) {
    throw new Error(`${id} is still ${after.agentType}: the API did not apply type = "${spec.agentType}"`);
  }
  if (spec.llm && after.llm !== spec.llm) {
    throw new Error(`${id} still runs ${after.llm}: the API did not apply llm = "${spec.llm}"`);
  }
  const changed: string[] = [];
  if (promptChanged) changed.push("prompt");
  if (after.version !== before.version) changed.push("settings");
  if (!changed.length) return [`${id} is up to date — nothing to deploy (version ${after.version})`];
  const lines = [`Deployed ${id}: ${changed.join(" and ")} updated (version ${before.version} → ${after.version})`];
  if (after.agentType !== before.agentType || after.llm !== before.llm) {
    lines.push(`  now ${after.agentType} · ${after.llm} for new sessions (was ${before.agentType} · ${before.llm})`);
  }
  if (spec.skills && after.version !== before.version) {
    lines.push(`  Skills apply to new sessions; running sessions keep the skills they started with — start one with \`sky session create ${id}\`.`);
  }
  return lines;
}
