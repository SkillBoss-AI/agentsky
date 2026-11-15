"use strict";

// The one table of the harnesses that run on this Mac and what a run of one spends: read by the main process and
// bundled into the renderer, so neither branches on a harness name to decide a product behavior.

const { LOCAL_HARNESSES, LOCAL_SUBSCRIPTION_ROUTES } = require("./subscription-models.json");

const PLAN_BY_PROVIDER = Object.fromEntries(Object.values(LOCAL_HARNESSES).map((harness) => [harness.provider, harness.plan]));
const LOCAL_HARNESS_IDS = Object.freeze(Object.keys(LOCAL_HARNESSES));
const DEFAULT_LOCAL_HARNESS = "codex";

/** Whether `id` names a harness that runs on this Mac. */
function isLocalHarness(id) {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(LOCAL_HARNESSES, id);
}

/** The name a person reads for a local harness id ("Claude Code"); an unknown id reads as itself. */
function harnessName(id) {
  return LOCAL_HARNESSES[id]?.name ?? String(id ?? "");
}

/** The other harness that runs on this Mac, or null when `id` is not one or has no other. */
function otherLocalHarness(id) {
  return isLocalHarness(id) ? LOCAL_HARNESS_IDS.find((candidate) => candidate !== id) ?? null : null;
}

/** The local harness whose own login spends `provider`'s plan ("anthropic" → "claude_code"), or null. */
function harnessForProvider(provider) {
  return LOCAL_HARNESS_IDS.find((id) => LOCAL_HARNESSES[id].provider === provider) ?? null;
}

/** The plan a provider sells, as a person names it ("openai" → "ChatGPT"), or null for a provider with no plan here. */
function planName(provider) {
  return PLAN_BY_PROVIDER[provider] ?? null;
}

/**
 * What a run of `harness` on `model` spends: the provider whose plan pays for it, that plan's name, and the local
 * harness whose login is used (`signInAgent`). A harness on the other provider's model (Claude Code on GPT-6.1 Sol,
 * Codex on Claude Opus 5.5) spends that provider's plan through the other harness's login; a native model, or no
 * model, spends the harness's own. An unknown harness has no provider and spends "AI".
 */
function describeLocalRun({ harness, model = null } = {}) {
  const own = LOCAL_HARNESSES[harness] ?? null;
  const route = (typeof model === "string" && model && LOCAL_SUBSCRIPTION_ROUTES[harness]?.[model]) || null;
  const provider = route?.provider ?? own?.provider ?? null;
  return {
    harness: harness ?? null,
    model: typeof model === "string" && model ? model : null,
    name: harnessName(harness),
    provider,
    plan: PLAN_BY_PROVIDER[provider] ?? "AI",
    signInAgent: route?.signInAgent ?? harness ?? null,
  };
}

/** Saved model choices belong to their billing source; legacy fields are the native-plan choice. */
function localEnginePreference(chat, billing) {
  const saved = billing === "agentsky" ? chat?.gatewayEngine : chat;
  return { model: saved?.model ?? null, effort: saved?.effort ?? null };
}

/** Update one billing source without replacing the other source's choice. */
function localEnginePreferencePatch(engine, billing) {
  const choice = { model: engine.model ?? null, effort: engine.effort ?? null };
  return billing === "agentsky" ? { gatewayEngine: choice } : choice;
}

module.exports = { localEnginePreference, localEnginePreferencePatch, LOCAL_HARNESSES, LOCAL_HARNESS_IDS, DEFAULT_LOCAL_HARNESS, LOCAL_SUBSCRIPTION_ROUTES, isLocalHarness, harnessName, otherLocalHarness, harnessForProvider, planName, describeLocalRun };
