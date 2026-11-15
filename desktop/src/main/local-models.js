"use strict";

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { cliEnv } = require("./local-runner");
const { CLAUDE_PLAN_MODELS, CHATGPT_PLAN_MODELS, MODEL_LABELS, LOCAL_SUBSCRIPTION_ROUTES } = require("../shared/subscription-models.json");

const CACHE_MS = 10 * 60_000;
const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const CLAUDE_FAMILIES = ["opus", "sonnet", "fable"];
const TRANSCRIPT_TAIL_BYTES = 256 * 1024;
const RECENT_PROJECTS = 8;

/** The newest model of each family in `ids`, which lists each family newest first: a model's family is its ID without its version numbers. */
function newestOfEachFamily(ids) {
  const seen = new Set();
  return ids.filter((id) => {
    const family = id.replace(/\d+([.-]\d+)*/g, "#");
    if (seen.has(family)) return false;
    seen.add(family);
    return true;
  });
}

/** The name of a Claude Code family alias: the newest model of that family, which is what the alias runs. */
const claudeFamilyName = (family) => MODEL_LABELS[CLAUDE_PLAN_MODELS.find((id) => id.startsWith(`claude-${family}-`))] ?? family[0].toUpperCase() + family.slice(1);
const CLAUDE_MODELS = CLAUDE_FAMILIES.map((id) => ({ id, name: claudeFamilyName(id) }));

/** What a person reads for a model ID or family alias a native agent reports. */
function nativeModelName(id) {
  const bare = id.replace(/\[[^\]]*\]$/, "");
  return MODEL_LABELS[bare] ?? (CLAUDE_FAMILIES.includes(bare) ? claudeFamilyName(bare) : bare);
}

const usableModel = (value) => (typeof value === "string" && value.trim() && !value.startsWith("<") ? value.trim() : null);
const usableEffort = (value) => (typeof value === "string" && value.trim() ? value.trim().toLowerCase() : null);

async function readText(file) {
  try { return await fs.promises.readFile(file, "utf8"); } catch { return null; }
}

/** A top-level string setting in Codex's config.toml; tables that follow it are profiles and other agents' settings. */
function tomlSetting(text, key) {
  for (const line of String(text ?? "").split("\n")) {
    if (line.trimStart().startsWith("[")) return null;
    const match = line.match(new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`));
    if (match) return match[1];
  }
  return null;
}

async function newestEntries(folder, keep, limit) {
  const names = await fs.promises.readdir(folder).catch(() => []);
  const stated = await Promise.all(names.filter(keep).map(async (name) => {
    const stat = await fs.promises.stat(path.join(folder, name)).catch(() => null);
    return stat ? { name, at: stat.mtimeMs } : null;
  }));
  return stated.filter(Boolean).sort((a, b) => b.at - a.at).slice(0, limit).map((entry) => path.join(folder, entry.name));
}

/** The model and thinking level of the last answer in a Claude Code transcript, read from its tail. */
async function transcriptEngine(file) {
  const handle = await fs.promises.open(file, "r").catch(() => null);
  if (!handle) return null;
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, TRANSCRIPT_TAIL_BYTES);
    const { buffer } = await handle.read(Buffer.alloc(length), 0, length, size - length);
    for (const line of buffer.toString("utf8").split("\n").reverse()) {
      if (!line.includes('"assistant"')) continue;
      let record = null;
      try { record = JSON.parse(line); } catch { continue; }
      const model = record?.type === "assistant" ? usableModel(record.message?.model) : null;
      if (model) return { model, effort: usableEffort(record.effort) };
    }
    return null;
  } finally {
    await handle.close();
  }
}

/** Claude Code keeps no default in settings until someone sets one, so the newest transcript says what it last ran. */
async function latestClaudeEngine(root) {
  const projects = path.join(root, "projects");
  const folders = await newestEntries(projects, () => true, RECENT_PROJECTS);
  const files = (await Promise.all(folders.map((folder) => newestEntries(folder, (name) => name.endsWith(".jsonl"), 1)))).flat();
  const newest = await Promise.all(files.map(async (file) => ({ file, at: (await fs.promises.stat(file).catch(() => null))?.mtimeMs ?? 0 })));
  for (const { file } of newest.sort((a, b) => b.at - a.at)) {
    const engine = await transcriptEngine(file);
    if (engine) return engine;
  }
  return null;
}

/** Codex's own model catalog (`codex debug models`) as the models a person can pick, each with its thinking levels. */
function codexModels(catalog) {
  const models = Array.isArray(catalog?.models) ? catalog.models : [];
  return models
    .filter((model) => typeof model?.slug === "string" && model.slug && model.visibility === "list")
    .sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99))
    .map((model) => ({
      id: model.slug,
      name: MODEL_LABELS[model.slug] ?? (typeof model.display_name === "string" && model.display_name ? model.display_name : model.slug),
      efforts: (Array.isArray(model.supported_reasoning_levels) ? model.supported_reasoning_levels : [])
        .map((level) => level?.effort)
        .filter((effort) => typeof effort === "string" && effort),
    }));
}

function claudeModels() {
  return CLAUDE_MODELS.map((model) => ({ ...model, efforts: CLAUDE_EFFORTS }));
}

function readCodexCatalog(bin, run = execFile) {
  return new Promise((resolve) => {
    run(bin, ["debug", "models"], { timeout: 15_000, maxBuffer: 32 * 1024 * 1024, env: cliEnv(bin) }, (error, stdout) => {
      if (error) return resolve(null);
      try {
        resolve(JSON.parse(stdout));
      } catch {
        resolve(null);
      }
    });
  });
}

/**
 * The models and thinking levels an agent on this Mac can run with, read from the agent itself: Codex lists its own
 * catalog; Claude Code takes the family aliases its `--model` documents (each the latest of its family, Opus first) and
 * the levels its `--effort` documents. The other maker's models a plan can run follow, only the newest of each family.
 * An unavailable Codex catalog rejects so callers can offer retry.
 */
class LocalModels {
  constructor({ resolveBinary, run = execFile, now = () => Date.now(), env = process.env, home = os.homedir() }) {
    this.resolveBinary = resolveBinary;
    this.run = run;
    this.now = now;
    this.env = env;
    this.home = home;
    this.cache = new Map();
  }

  async list(agent) {
    if (agent === "claude_code") return [
      ...claudeModels().map((model) => ({ ...model, group: "Anthropic" })),
      ...newestOfEachFamily(CHATGPT_PLAN_MODELS).map((id) => ({ id, name: MODEL_LABELS[id], group: "OpenAI", signInAgent: LOCAL_SUBSCRIPTION_ROUTES.claude_code[id].signInAgent, efforts: [] })),
    ];
    if (agent !== "codex") return [];
    const cached = this.cache.get(agent);
    if (cached && this.now() - cached.at < CACHE_MS) return cached.models;
    const bin = await this.resolveBinary(agent);
    if (!bin) throw new Error("Codex is not installed on this Mac.");
    const native = codexModels(await readCodexCatalog(bin, this.run));
    if (!native.length) throw new Error("Could not read Codex models. Your current model still works.");
    const models = [...native.map((model) => ({ ...model, group: "OpenAI" })), ...newestOfEachFamily(CLAUDE_PLAN_MODELS).map((id) => ({ id, name: MODEL_LABELS[id], group: "Anthropic", signInAgent: LOCAL_SUBSCRIPTION_ROUTES.codex[id].signInAgent, efforts: [] }))];
    this.cache.set(agent, { at: this.now(), models });
    return models;
  }

  /**
   * What an agent runs when a chat pins nothing, as this person set it up: `{ model, name, effort }`, each null when
   * unconfirmed. A folder's own settings can still override it for a chat in that folder.
   */
  async nativeDefault(agent) {
    const engine = agent === "codex" ? await this.codexDefault() : agent === "claude_code" ? await this.claudeDefault() : null;
    const model = usableModel(engine?.model);
    return { model, name: model ? nativeModelName(model) : null, effort: usableEffort(engine?.effort) };
  }

  async codexDefault() {
    const text = await readText(path.join(this.env.CODEX_HOME || path.join(this.home, ".codex"), "config.toml"));
    return { model: tomlSetting(text, "model"), effort: tomlSetting(text, "model_reasoning_effort") };
  }

  async claudeDefault() {
    const root = this.env.CLAUDE_CONFIG_DIR || path.join(this.home, ".claude");
    let settings = null;
    try { settings = JSON.parse(await readText(path.join(root, "settings.json"))); } catch {}
    const model = usableModel(this.env.ANTHROPIC_MODEL) ?? usableModel(settings?.model) ?? usableModel(settings?.env?.ANTHROPIC_MODEL);
    const effort = usableEffort(this.env.CLAUDE_CODE_EFFORT_LEVEL) ?? usableEffort(settings?.effortLevel) ?? usableEffort(settings?.env?.CLAUDE_CODE_EFFORT_LEVEL);
    if (model && effort) return { model, effort };
    const latest = await latestClaudeEngine(root);
    return { model: model ?? latest?.model, effort: effort ?? latest?.effort };
  }
}

module.exports = { LocalModels, codexModels, claudeModels, newestOfEachFamily, CLAUDE_EFFORTS };
