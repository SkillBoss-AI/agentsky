// What the My agents Settings sheet sends: the web folder's settings form's
// rules, so a Mac save and a web save change the same things.



/**
 * The engines an agent's settings offer: the engines of `GET /threads/options`
 * as the platform answers them, which are the web pickers' own list, without
 * the person's saved agents the composer adds to it.
 */
export function settingsEngines(options) {
  return (options ?? []).filter((entry) => !entry.agentId);
}

/** Whether an agent on this engine and model runs on its own provider account, which then has to be set up. */
export const needsAccountSetup = (accounts, agentType, llm) => Boolean(accounts?.[agentType]?.ownAccountModels.includes(llm));

/**
 * The engine, model and effort the sheet shows for an agent.
 *
 * `engines` are the composer's engines, each with only the models it runs.
 * A saved model its engine no longer offers is shown as the current choice,
 * marked as no longer offered, rather than replaced by the first offered
 * model: that would make a rename quietly move the agent to another model.
 */
export function engineShown({ agent, engines, engine }) {
  let choice = engines.find((entry) => entry.agentType === engine.agentType) ?? null;
  const saved = engine.agentType === agent.agentType && engine.llm === agent.llm;
  if (choice && saved && !choice.models.some((entry) => entry.id === agent.llm)) {
    const retired = { id: agent.llm, name: `${agent.modelName ?? agent.llm} (no longer offered)`, efforts: [], retired: true };
    choice = { ...choice, models: [...choice.models, retired] };
  }
  const model = choice?.models.find((entry) => entry.id === engine.llm) ?? null;
  const effort = model?.retired ? (agent.reasoningEffort ?? null)
    : model?.efforts?.some((entry) => entry.value === engine.effort) ? engine.effort : null;
  return { choice, model, effort };
}

/**
 * The `settings` a save sends, or null when the name, engine, model and
 * effort are what the agent already has, as the web form's Save is disabled.
 */
export function settingsChange({ agent, engines, name, engine }) {
  const trimmed = name.trim().replace(/\s+/g, " ");
  const { choice, model, effort } = engineShown({ agent, engines, engine });
  if (!trimmed || !choice || !model) return null;
  const unchanged = trimmed === agent.name && choice.agentType === agent.agentType && model.id === agent.llm && effort === (agent.reasoningEffort ?? null);
  return unchanged ? null : { name: trimmed, agentType: choice.agentType, llm: model.id, reasoningEffort: effort };
}

/** Which channels and whether connectors an agent allows, as the platform stores the declaration. */
export function declarationOf(allowed, connectors, channels) {
  return { channels: channels.every((id) => allowed.has(id)) ? "all" : channels.filter((id) => allowed.has(id)), connectors: connectors ? "all" : "none" };
}

/** Whether two declarations allow different things; channel order does not count. */
export function supportChanged(before, after) {
  const key = (declaration) => JSON.stringify({
    channels: declaration.channels === "all" ? "all" : [...declaration.channels].sort(),
    connectors: declaration.connectors,
  });
  return key(before) !== key(after);
}

/** The line under an agent's name, as the web's `engineLine`: engine · model · effort. */
export function engineLine(agent) {
  return [agent.agentName, agent.modelName, agent.reasoningEffort].filter(Boolean).join(" · ");
}

/** The agents the Library's search matches, by name, engine or model, as the web's list filters. */
export function agentsMatching(agents, query) {
  const wanted = String(query ?? "").trim().toLowerCase();
  return agents.filter((agent) => `${agent.name} ${agent.agentName ?? ""} ${agent.modelName ?? ""}`.toLowerCase().includes(wanted));
}
