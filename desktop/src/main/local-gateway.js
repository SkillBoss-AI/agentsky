"use strict";

const { randomBytes } = require("node:crypto");
const { isLocalHarness } = require("../shared/local-run.cjs");

function smallModel(credential) {
  return (credential.models ?? []).find((entry) => /haiku/i.test(entry?.id ?? ""))?.id ?? credential.model;
}

/** Configure only the child process for AgentSky inference; never put its key in argv or user config. */
function gatewayLaunch(agent, credential, inherited = process.env) {
  if (!isLocalHarness(agent)) throw new Error("Unsupported local agent");
  const env = { ...inherited };
  for (const name of Object.keys(env)) if (name.startsWith("ANTHROPIC_") || name === "AGENTSKY_LOCAL_API_KEY") delete env[name];
  for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "ANTHROPIC_CUSTOM_HEADERS", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_ORG_ID", "OPENAI_PROJECT_ID"]) delete env[name];
  if (!credential.subscription) Object.assign(env, {
    SKY_API_TOKEN: credential.token,
    SKY_API_URL: credential.apiBase ?? "https://api.agentsky.dev/v1",
    SKY_WORKSPACE: "",
    SKY_UNIVERSE: "",
    AGENTSKY_API_KEY: credential.token,
  });
  if (agent === "claude_code") {
    const keyName = `AGENTSKY_DESKTOP_KEY_${randomBytes(12).toString("hex").toUpperCase()}`;
    const small = smallModel(credential);
    env[keyName] = credential.token;
    return {
      env,
      args: ["--model", credential.model],
      settings: {
        apiKeyHelper: `printf %s "$${keyName}"`,
        env: {
          ANTHROPIC_BASE_URL: credential.baseUrl,
          ANTHROPIC_MODEL: credential.model,
          ANTHROPIC_DEFAULT_OPUS_MODEL: credential.model,
          ANTHROPIC_DEFAULT_SONNET_MODEL: credential.model,
          ANTHROPIC_DEFAULT_HAIKU_MODEL: small,
          CLAUDE_CODE_SUBAGENT_MODEL: credential.model,
          ANTHROPIC_API_KEY: "",
          ANTHROPIC_AUTH_TOKEN: "",
          CLAUDE_CODE_OAUTH_TOKEN: "",
          CLAUDE_CODE_USE_BEDROCK: "",
          CLAUDE_CODE_USE_VERTEX: "",
          CLAUDE_CODE_USE_FOUNDRY: "",
          ANTHROPIC_CUSTOM_HEADERS: "",
        },
      },
    };
  }
  const provider = { name: "AgentSky", base_url: `${credential.baseUrl}/v1`, env_key: "AGENTSKY_LOCAL_API_KEY", wire_api: "responses", requires_openai_auth: false };
  const table = Object.entries(provider).map(([name, value]) => `${name}=${JSON.stringify(value)}`).join(",");
  env.AGENTSKY_LOCAL_API_KEY = credential.token;
  return { env, args: ["-c", 'model_provider="agentsky"', "-c", `model_providers.agentsky={${table}}`, "--model", credential.model] };
}

/** Gateway settings are the validated platform selection for this turn. */
function effectiveLocalEngine({ model = null, effort = null }, gateway = null) {
  return gateway ? { model: gateway.model ?? null, effort: gateway.effort ?? null } : { model, effort };
}

/** The platform composer offer in the local model-picker format. */
function gatewayModels(choice) {
  return (choice?.models ?? []).map((model) => ({
    id: model.id, name: model.name ?? model.id, group: model.group ?? null,
    efforts: (model.efforts ?? []).map((effort) => effort.value),
    defaultEffort: model.defaultEffort ?? null,
    recommended: model.id === choice.defaultModel,
  }));
}

/** Validate a local wallet selection against the same platform offer the picker reads. */
function gatewayEngine(choice, requested = {}) {
  const models = gatewayModels(choice);
  const model = requested.model
    ? models.find((entry) => entry.id === requested.model)
    : models.find((entry) => entry.recommended) ?? models[0];
  if (!model) throw Object.assign(new Error(requested.model ? "This model is unavailable for this agent. Choose another model." : "No AgentSky model is available for this local agent. Try again later."), { code: "required_action" });
  const effort = requested.effort || model.defaultEffort || null;
  if (effort && !model.efforts.includes(effort)) throw Object.assign(new Error("This thinking level is unavailable for the selected model."), { code: "required_action" });
  return { model: model.id, effort };
}

/**
 * Reads what the model picker shows, tolerating a slow or failed read: one retry, then the last answer `key` read
 * (the same account and agent), so a brief API stall does not empty the picker. Throws only when nothing was ever read.
 */
async function lastGoodRead(read, key, kept) {
  try {
    const value = await read();
    kept.set(key, value);
    return value;
  } catch (first) {
    try {
      const value = await read();
      kept.set(key, value);
      return value;
    } catch {
      if (kept.has(key)) return kept.get(key);
      throw first;
    }
  }
}

module.exports = { gatewayLaunch, effectiveLocalEngine, gatewayModels, gatewayEngine, lastGoodRead };
