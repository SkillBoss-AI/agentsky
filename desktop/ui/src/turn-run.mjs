import { html } from "htm/preact/standalone";
import { formatElapsed } from "./cost-readout.mjs";
import { computerUseLine, computerUsePlaces, computerUseUnlisted, parseTurnRun, runnerLabel, surfaceLabel } from "./web-turn-run.mjs";

import { isBlindChat } from "./comparison-result-model.mjs";
import { t } from "./i18n.mjs";
import { harnessName, isLocalHarness } from "../../src/shared/local-run.cjs";

const learned = { agents: new Map(), models: new Map(), efforts: new Map() };

/** Learns the display names of agents, models and efforts from the composer's options, so run lines name them as the pickers do. */
export function learnEngineNames(options) {
  for (const agent of Array.isArray(options) ? options : []) {
    if (agent?.agentType && agent.name) learned.agents.set(agent.agentType, agent.name);
    for (const model of Array.isArray(agent?.models) ? agent.models : []) {
      if (model?.id && model.name) learned.models.set(model.id, model.name);
      for (const effort of Array.isArray(model?.efforts) ? model.efforts : []) if (effort?.value && effort.name) learned.efforts.set(effort.value, effort.name);
    }
  }
}

const agentLabel = (agent) => (agent ? (isLocalHarness(agent) ? harnessName(agent) : learned.agents.get(agent) ?? agent) : agent);
const modelLabel = (model) => (model ? learned.models.get(model) ?? model : model);
const effortLabel = (effort) => (effort ? learned.efforts.get(effort) ?? effort : effort);

/**
 * What a person's turn shows of its run record. Only a turn that used this Mac's screen shows anything: `line`, what it
 * did there, `details`, the `[label, value]` rows behind it, and `actions`, the computer-use steps grouped by app window
 * (`places`) with how many actions were not kept (`more`), or null. `actor` is the sender's name when the chat shows one;
 * `tookMs` how long the reply took. Null for every other turn.
 */
export function turnRunView(value, { actor = null, tookMs = null, chat = null } = {}) {
  const run = parseTurnRun(value);
  if (!run) return null;
  const recorded = run.environment ?? {};
  const env = isBlindChat(chat) ? { ...recorded, agent: undefined, agentVersion: undefined, model: undefined, effort: undefined } : recorded;
  const shown = { ...run, environment: { ...env, agent: agentLabel(env.agent), model: modelLabel(env.model), effort: effortLabel(env.effort) } };
  const line = computerUseLine(run.computerUse);
  if (!line) return null;
  const details = [
    ["Sent from", surfaceLabel(run.origin.surface)],
    ["By", actor],
    ["Ran on", runnerLabel(run.runner)],
    ["Agent", [agentLabel(env.agent), env.agentVersion].filter(Boolean).join(" ")],
    ["Model", [shown.environment.model, shown.environment.effort].filter(Boolean).join(" ")],
    ["Folder", env.folder],
    ["Repository", env.repo],
    ["Branch", env.branch],
    ["Commit", [env.commit, env.dirty ? "uncommitted changes" : null].filter(Boolean).join(", ")],
    ["Can reach", env.reach?.join(", ")],
    ["Computer use", computerUseLine(run.computerUse)],
    ["Reply took", Number.isFinite(tookMs) && tookMs >= 0 ? formatElapsed(tookMs) : null],
  ].filter(([, text]) => typeof text === "string" && text !== "");
  const places = computerUsePlaces(run.computerUse);
  const actions = places.length ? { places, more: computerUseUnlisted(run.computerUse) } : null;
  return { line, details, actions };
}

function TurnRunActions({ actions }) {
  return html`
    <details class="turn-run-actions" data-turn-run-actions>
      <summary>${t("View actions")}</summary>
      <ol class="turn-run-places">
        ${actions.places.map((place, index) => html`
          <li key=${index}>
            <div class="turn-run-place"><span>${place.app}</span>${place.window ? html`<span class="turn-run-window">${place.window}</span>` : null}</div>
            <ol class="turn-run-steps">${place.steps.map((step, at) => html`<li key=${at}>${step}</li>`)}</ol>
          </li>
        `)}
      </ol>
      ${actions.more ? html`<p class="turn-run-more">${actions.more === 1 ? t("1 more action") : t("{more} more actions", { more: actions.more })} ${t("not listed")}</p>` : null}
    </details>
  `;
}

/** The run line under a person's turn; clicking it opens the details of where and how the turn ran. */
export function TurnRunRecord({ run, actor = null, tookMs = null, chat = null }) {
  const view = turnRunView(run, { actor, tookMs, chat });
  if (!view) return null;
  return html`
    <details class="turn-run" data-turn-run>
      <summary>${view.line}</summary>
      <dl class="turn-run-details">
        ${view.details.map(([label, text]) => html`<div key=${label}><dt>${label}</dt><dd>${text}</dd></div>`)}
      </dl>
      ${view.actions ? html`<${TurnRunActions} actions=${view.actions} />` : null}
    </details>
  `;
}
