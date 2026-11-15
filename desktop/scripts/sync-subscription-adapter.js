"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "../..");
if (!fs.existsSync(path.join(root, "py/agent/core/src/agent/core/subscription-adapter.cjs"))) {
  for (const name of ["src/main/subscription-adapter.cjs", "src/shared/subscription-models.json", "resources/subscription-adapter-source.json", "resources/subscription-adapter-LICENSE"]) {
    if (!fs.existsSync(path.join(__dirname, "..", name))) throw new Error(`Missing committed subscription resource: ${name}`);
  }
  process.exit(0);
}
const files = new Map([
  ["desktop/src/main/subscription-adapter.cjs", fs.readFileSync(path.join(root, "py/agent/core/src/agent/core/subscription-adapter.cjs"), "utf8")],
]);
const workflowPath = path.join(root, ".github/workflows/sub-pool-gateway.yml");
const pinnedSource = path.join(root, "desktop/resources/subscription-adapter-source.json");
const revision = fs.existsSync(workflowPath)
  ? fs.readFileSync(workflowPath, "utf8").match(/^  CLIPROXY_REF: ([a-f0-9]{40})$/m)?.[1]
  : JSON.parse(fs.readFileSync(pinnedSource, "utf8")).revision;
if (typeof revision !== "string" || !/^[a-f0-9]{40}$/.test(revision)) throw new Error("Missing pinned subscription executor revision");
files.set("desktop/resources/subscription-adapter-source.json", `${JSON.stringify({ repository: "https://github.com/router-for-me/CLIProxyAPI", revision }, null, 2)}\n`);
files.set("desktop/resources/subscription-adapter-LICENSE", fs.readFileSync(path.join(root, "py/agent/core/src/agent/core/CLIProxyAPI-LICENSE"), "utf8"));
const spec = fs.readFileSync(path.join(root, "ts/packages/spec/src/index.ts"), "utf8");
const models = {};
for (const name of ["CLAUDE_PLAN_MODELS", "CHATGPT_PLAN_MODELS"]) {
  const match = spec.match(new RegExp(`export const ${name}:[\\s\\S]*?new Set\\(\\[([\\s\\S]*?)\\]\\)`));
  if (!match) throw new Error(`Missing ${name}`);
  models[name] = Array.from(match[1].matchAll(/"([^"]+)"/g), (entry) => entry[1]);
}
const metadata = spec.match(/export const LLM_META:[\s\S]*?= \{([\s\S]*?)\n\};/)?.[1];
if (!metadata) throw new Error("Missing canonical model labels");
const labels = Object.fromEntries(Array.from(metadata.matchAll(/"([^"\n]+)": \{ label: "([^"\n]+)"/g), (entry) => [entry[1], entry[2]]));
models.MODEL_LABELS = Object.fromEntries([...models.CLAUDE_PLAN_MODELS, ...models.CHATGPT_PLAN_MODELS].map((id) => {
  if (!labels[id]) throw new Error(`Missing canonical label for ${id}`);
  return [id, labels[id]];
}));
const providerNames = spec.match(/export const MODEL_SUBSCRIPTION_PROVIDER_NAME:[\s\S]*?= \{([\s\S]*?)\n\};/)?.[1];
if (!providerNames) throw new Error("Missing canonical plan names");
const planOf = Object.fromEntries(Array.from(providerNames.matchAll(/(\w+): "([^"]+)"/g), (entry) => [entry[1], entry[2]]));
models.LOCAL_HARNESSES = Object.fromEntries([["claude_code", "anthropic"], ["codex", "openai"]].map(([id, provider]) => {
  const name = spec.match(new RegExp(`\\n  ${id}: \\{\\n\\s*label: "([^"]+)"`))?.[1];
  if (!name) throw new Error(`Missing canonical label for ${id}`);
  if (!planOf[provider]) throw new Error(`Missing canonical plan name for ${provider}`);
  return [id, { name, provider, plan: planOf[provider] }];
}));
models.LOCAL_SUBSCRIPTION_ROUTES = {
  claude_code: Object.fromEntries(models.CHATGPT_PLAN_MODELS.map((id) => [id, { provider: "openai", signInAgent: "codex" }])),
  codex: Object.fromEntries(models.CLAUDE_PLAN_MODELS.map((id) => [id, { provider: "anthropic", signInAgent: "claude_code" }])),
};
files.set("desktop/src/shared/subscription-models.json", `${JSON.stringify(models, null, 2)}\n`);
for (const [name, content] of files) {
  const destination = path.join(root, name);
  if (process.argv.includes("--check")) {
    if (!fs.existsSync(destination) || fs.readFileSync(destination, "utf8") !== content) throw new Error(`${name} is stale; run node desktop/scripts/sync-subscription-adapter.js`);
  } else { fs.mkdirSync(path.dirname(destination), { recursive: true }); fs.writeFileSync(destination, content); }
}
