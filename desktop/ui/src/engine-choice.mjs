import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { AGENT_LOGOS } from "./web-logos.mjs";
import { MAKER_MARKS } from "./web-makers.mjs";
import { Icon } from "./icons.mjs";
import { EngineMark } from "./engine-mark.mjs";
import { openSelect } from "./menu.mjs";
import { t } from "./i18n.mjs";
import { agentEntries, agentModelEntries, agentModelOf, entryGroups, entryText, modelEntries, modelNameBeside, shortList } from "./composer-state.mjs";

import { Select } from "./parts.mjs";

/** An agent's official mark for menu rows, by its engine. */
export const agentLogo = (agent) => AGENT_LOGOS[String(agent.engineType ?? agent.agentType).toLowerCase()];

const choiceOption = (entry) => html`<option key=${entry.value} value=${entry.value} disabled=${entry.disabled === true} data-icon=${entry.icon?.src} data-invert=${entry.icon?.invert ? "true" : undefined} data-checked=${entry.checked ? "true" : undefined}>${entryText(entry)}</option>`;

const MORE = "__more__";

/**
 * The app's one picker: a face (the chosen entry's name, or `face`) over a
 * native <select> that opens the app's menu, with grouped entries and their
 * marks. `placeholder` makes it an action list that rests on an empty value.
 * An `aside` entry is a setting beside the value: picking it leaves the value
 * chosen, and its `checked` marks it in the menu.
 */
export function Choice({ label, kind = label, value, entries: all, disabled = false, onChange, face = null, title = label, placeholder = null, open = 0, onClose = null, class: extra = "", short = 0 }) {
  const select = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const entries = expanded ? all : shortList(all, value, short);
  const more = entries !== all;
  useEffect(() => {
    if (expanded && select.current) void openSelect(select.current);
  }, [expanded]);
  useEffect(() => {
    if (!open) return;
    let active = true;
    const trigger = select.current?.closest(".composer-card")?.querySelector(".composer-add");
    void openSelect(select.current).finally(() => {
      if (!active) return;
      onClose?.();
      if (onClose && trigger?.isConnected) trigger.focus();
    });
    return () => { active = false; };
  }, [open]);
  const chosen = entries.find((entry) => entry.value === value) ?? (placeholder === null ? entries[0] : null);
  return html`
    <label class=${`composer-choice ${face ? "is-icon" : ""} ${disabled ? "is-disabled" : ""} ${extra}`} data-choice=${kind} data-tooltip=${title}>
      <span class="composer-choice-face">${face ?? chosen?.name ?? placeholder ?? ""}</span>
      <${Icon} name="lucide-chevron-down" size=${14} />
      <${Select} selectRef=${select} value=${value} disabled=${disabled} aria-label=${label} onChange=${(event) => { const next = event.target.value; if (next === MORE) { event.target.value = value; setExpanded(true); return; } if (placeholder !== null) event.target.value = ""; else if (entries.find((entry) => entry.value === next)?.aside) event.target.value = value; onChange(next); }}>
        ${placeholder !== null ? html`<option value="">${placeholder}</option>` : null}
        ${entryGroups(entries)?.map(({ group, entries: members }) => html`
            <optgroup key=${group} label=${group}>${members.map(choiceOption)}</optgroup>`) ?? entries.map(choiceOption)}
        ${more ? html`<option value=${MORE}>${t("More models…")}</option>` : null}
      </${Select}>
    </label>
  `;
}

/** Who makes a model the catalog names no maker for, read from its name. */
const MAKER_BY_NAME = [[/^claude/i, "Anthropic"], [/^(gpt|o\d|codex)/i, "OpenAI"], [/^gemini/i, "Google"], [/^deepseek/i, "DeepSeek"], [/^kimi/i, "Moonshot AI"], [/^glm/i, "Z.ai"], [/^grok/i, "xAI"], [/^muse/i, "Meta"], [/^minimax/i, "MiniMax"], [/^(qwen|qwq)/i, "Qwen"], [/^seed/i, "Bytedance"], [/^mistral/i, "Mistral"]];

/** A model's maker's mark as a menu row draws it, the one the web's Market draws; undefined when it has none, as "Auto" has. */
export function modelMark(model) {
  const maker = model.maker && MAKER_MARKS[model.maker] ? model.maker : MAKER_BY_NAME.find(([name]) => name.test(model.name ?? ""))?.[1];
  const mark = maker ? MAKER_MARKS[maker] : null;
  if (!mark) return undefined;
  return { src: mark.src ?? `data:image/svg+xml,${encodeURIComponent(mark.svg.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" '))}`, invert: mark.tone === "ink" };
}

function modelMenu(models, agentName) {
  return modelEntries(models).map((entry, index) => ({ ...entry, name: entry.value === "" ? t(entry.name) : modelNameBeside(agentName, entry.name), icon: modelMark(models[index]) }));
}

/** An agent as a picker face: its mark and its name. */
export function AgentFace({ agentType, name }) {
  return html`<${EngineMark} agentType=${agentType} name=${name} /><span class="composer-agent-name">${name}</span>`;
}

/**
 * The one agent and model picker: the models with their makers' marks, then
 * the chosen model's thinking levels in a menu of their own. Used by the composer, a chat's fork, and My
 * agents. `agents` fills the agent menu (or `entries` replaces it, as the new
 * chat adds this Mac's agents); `agent` is the chosen one, whose `models` fill
 * the model menu. `onAgentClick` turns the agent into a button instead (a
 * chat's agent changes only by forking). Without `onModel` only the agent
 * shows. `defaultEffort` names an extra "use the default" level valued "", which
 * `agent.nativeEffort` replaces with the real level when it is one of the model's.
 * With `rows` each picker is a Setting Row of its own, named `rows.agent`, Model
 * and Thinking level, with `rows.modelLine` under Model. While `locked`, the model and
 * thinking menus are disabled and their tooltip says `reason`. Each change of `agentOpen` opens the agent menu, and
 * `onAgentClose` hears when that menu closes. While `loading` the agent's models, the model and thinking menus are
 * skeletons in their places, so nothing moves when they arrive; so are they while the agent is known and its model not yet, unless its models `failed` to load, when the failure notice is the only state shown. A model menu of one entry is plain text.
 */
export function EngineChoice({
  agents = [], entries = null, agent = null, agentValue = agent?.agentType ?? "", agentFace = null, agentTitle = "Agent",
  llm = "", effort = null, disabled = false, locked = disabled, reason = null, showEffort = true, defaultEffort = null,
  labels = {}, onAgent = null, onAgentClick = null, onModel = null, onEffort = null, rows = null, agentOpen = 0, onAgentClose = null, loading = false, failed = false,
}) {
  const heldTitle = (label) => (locked && reason ? reason : label);
  const menu = entries ?? agentEntries(agents, agentLogo);
  const model = agent?.models.find((entry) => entry.id === llm) ?? null;
  const efforts = showEffort && onEffort ? (model?.efforts ?? []).map(entry => ({ ...entry, name: t(entry.name) })) : [];
  const nativeLevel = efforts.find((entry) => entry.value === agent?.nativeEffort) ?? null;
  const levels = efforts.length > 0 && defaultEffort ? [{ value: "", name: nativeLevel?.name ?? t(defaultEffort) }, ...efforts.filter((entry) => entry !== nativeLevel || entry.value === effort)] : efforts;
  const modelChoices = agent ? modelMenu(agent.models, agent.name) : [];
  const mark = model ? modelMark(model) : undefined;
  const modelFace = mark ? html`<img class="composer-model-mark" src=${mark.src} alt="" data-invert=${mark.invert} /><span>${modelNameBeside(agent.name, model.name)}</span>` : null;
  const face = agentFace ?? (agent ? html`<${AgentFace} agentType=${agent.engineType ?? agent.agentType} name=${agent.name} />` : null);
  if (menu.length === 0 && !agent) return null;
  const row = (name, line, control) => (rows ? html`<div class="setting"><span class="setting-text"><strong>${name}</strong>${line ? html`<span>${line}</span>` : null}</span><span class="setting-value">${control}</span></div>` : control);
  const pickers = html`
      ${onAgentClick && agent ? html`
        <button type="button" class="composer-choice" data-choice="Agent" data-session-agent data-tooltip=${agentTitle} aria-label=${t("{agent}: {name}. Switch agent", { agent: t(labels.agent ?? "Agent"), name: agent.name })} onClick=${onAgentClick}>
          <span class="composer-choice-face">${face}</span>
          <${Icon} name="lucide-chevron-down" size=${14} />
        </button>
      ` : menu.length > 0 ? row(rows?.agent, null, html`<${Choice} label=${t(labels.agent ?? "Agent")} kind="Agent" title=${agentTitle} value=${agentValue} disabled=${disabled} face=${face} entries=${menu} open=${agentOpen} onClose=${onAgentClose} onChange=${onAgent} />`) : null}
      ${onModel && agent && model && modelChoices.length === 1 ? row(t("Model"), rows?.modelLine, html`<span class=${`composer-choice is-fixed ${locked ? "is-disabled" : ""}`} data-choice="Model" data-tooltip=${heldTitle(t(labels.model ?? "Model"))}><span class="composer-choice-face">${modelFace ?? modelChoices[0].name}</span></span>`) : null}
      ${onModel && agent && model && modelChoices.length > 1 ? row(t("Model"), rows?.modelLine, html`<${Choice} label=${t(labels.model ?? "Model")} kind="Model" title=${heldTitle(t(labels.model ?? "Model"))} value=${model.id} disabled=${locked}
          face=${modelFace}
          entries=${modelChoices} short=${8} onChange=${onModel} />`) : null}
      ${onModel && agent && model && levels.length > 0 ? row(t("Thinking level"), null, html`<${Choice} label=${t(labels.effort ?? "Thinking level")} kind="Thinking level" title=${heldTitle(t(labels.effort ?? "Thinking level"))} value=${effort ?? ""} disabled=${locked}
          entries=${levels} onChange=${onEffort} />`) : null}
      ${onModel && agent && !model && !failed && (loading || !llm || !agent.models?.length) && !rows ? html`<span class="composer-choice-skeleton" data-skeleton="model" aria-hidden="true"></span><span class="composer-choice-skeleton" data-skeleton="effort" aria-hidden="true"></span>` : null}
  `;
  return rows ? pickers : html`<span class="composer-engine" data-engine-picker>${pickers}</span>`;
}

/**
 * The one "pick an agent and a model together" control: an action list of
 * `agents`' models grouped under each agent, resting on `placeholder`, that
 * calls `onPick({ agentType, llm })`. `face` replaces the resting text (the
 * new chat's "+ Compare"); `open` changes to open its menu.
 */
export function AgentModelChoice({ agents, label, placeholder, face = null, title = label, disabled = false, open = 0, onClose = null, onPick, class: extra = "" }) {
  return html`<${Choice} label=${label} title=${title} value="" placeholder=${placeholder} face=${face} disabled=${disabled} open=${open} onClose=${onClose} class=${extra}
    entries=${agentModelEntries(agents, (_agent, model) => modelMark(model))} onChange=${(value) => { const picked = agentModelOf(value); if (picked) onPick(picked); }} />`;
}
