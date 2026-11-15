import { t } from "./i18n.mjs";
import { formatFileSize } from "./web-file-readers.mjs";
import { LOCAL_HARNESSES, LOCAL_HARNESS_IDS, describeLocalRun } from "../../src/shared/local-run.cjs";

/** The platform's cap on one attachment. */
export const MAX_ATTACHMENT_BYTES = 32 * 1024 * 1024;

/** What the text box asks for while the next send is a goal. */
export const GOAL_PLACEHOLDER = "Describe your goal, define measurable outcomes for best results";

/** The platform's ceiling on a goal's objective. */
export const GOAL_OBJECTIVE_MAX_LENGTH = 4000;

const MEDIA_TYPES = {
  png: "image/png", webp: "image/webp", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", ico: "image/x-icon", bmp: "image/bmp", tiff: "image/tiff", tif: "image/tiff",
  pdf: "application/pdf", txt: "text/plain", md: "text/markdown", csv: "text/csv", html: "text/html", htm: "text/html", xml: "application/xml", rtf: "application/rtf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  doc: "application/msword", xls: "application/vnd.ms-excel", ppt: "application/vnd.ms-powerpoint", odt: "application/vnd.oasis.opendocument.text", ods: "application/vnd.oasis.opendocument.spreadsheet", odp: "application/vnd.oasis.opendocument.presentation",
  zip: "application/zip", tar: "application/x-tar", gz: "application/gzip", tgz: "application/x-tar", bz2: "application/x-bzip2", "7z": "application/x-7z-compressed", rar: "application/vnd.rar",
  css: "text/css", js: "text/javascript", mjs: "text/javascript", cjs: "text/javascript", ts: "text/typescript", tsx: "text/typescript", jsx: "text/javascript", json: "application/json",
  yaml: "application/yaml", yml: "application/yaml", toml: "application/toml", ini: "text/plain", env: "text/plain", py: "text/x-python", rb: "text/x-ruby", go: "text/x-go", java: "text/x-java-source",
  c: "text/x-csrc", cpp: "text/x-c++src", h: "text/x-chdr", hpp: "text/x-c++hdr", rs: "text/x-rustsrc", sh: "application/x-sh", bash: "application/x-sh", zsh: "application/x-sh", fish: "application/x-sh",
  sql: "application/sql", graphql: "application/graphql", proto: "text/plain", dockerfile: "text/plain", tf: "text/plain", lock: "text/plain",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac", m4a: "audio/mp4", aac: "audio/aac",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", avi: "video/x-msvideo", mkv: "video/x-matroska",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
};

/** The media type an attachment travels under: the one the system gave it, else the one its extension names. */
export function mediaTypeFor(fileName, declaredType) {
  const declared = (declaredType ?? "").trim();
  if (declared && declared !== "application/octet-stream") return declared;
  const extension = String(fileName).toLowerCase().split(".").pop() ?? "";
  return Object.hasOwn(MEDIA_TYPES, extension) ? MEDIA_TYPES[extension] : "application/octet-stream";
}

/** The project control's line while a folder is copied to the cloud: packing, how much has gone up, then unpacking. */
export function copyProgressNote(progress) {
  if (progress?.phase === "packing") return "Packing the folder…";
  if (progress?.phase === "importing") return "Unpacking the folder in the cloud…";
  if (progress?.phase !== "uploading" || !(progress.total > 0)) return null;
  const percent = Math.min(100, Math.floor((progress.sent / progress.total) * 100));
  return `Copying to the cloud… ${percent}% of ${formatFileSize(progress.total)}`;
}

/** Whether a folder handed over live is gone from this Mac while it is online, so the composer should stop offering it. */
export function liveFolderGone(project, macStatus) {
  if (!project?.live || macStatus?.status !== "online") return false;
  return !(macStatus.mounts ?? []).some((mount) => mount.id === project.mount?.id);
}

/** Why a file cannot be attached, in the words the platform would use, or null when it can. */
export function attachmentRejection(file) {
  if (file.size === 0) return `${file.name} is empty`;
  if (file.size > MAX_ATTACHMENT_BYTES) return `${file.name} is ${formatFileSize(file.size)} — the limit is 32 MB`;
  return null;
}

/** The files a paste or a drop carried; none for a paste of plain text. */
export function filesFromTransfer(data) {
  if (!data) return [];
  const fromItems = Array.from(data.items ?? []).filter((item) => item.kind === "file").map((item) => item.getAsFile()).filter(Boolean);
  return fromItems.length > 0 ? fromItems : Array.from(data.files ?? []);
}

/**
 * The identity a send carries, so a retry after a failure is the same request and lands once, as the web's sends do.
 * A retry of the same material (`text`, the ids of its `files`, and `scope`: anything else that makes it a different
 * request, such as the agent a new chat starts on) answers `previous` unchanged; anything changed is a new request
 * with a new id. Forget the delivery once the send landed.
 */
export function sendDelivery(previous, { text, files = [], scope = "" }, newId = () => crypto.randomUUID()) {
  const key = JSON.stringify([text, (files ?? []).map((file) => file.id), scope]);
  return previous && previous.key === key ? previous : { id: newId(), key };
}

/** The commands a harness reads itself when a message starts with them, by agent type; "/" lists them with the composer's own. */
export const AGENT_COMMANDS = {
  claude_code: [{ name: "compact", label: "Compact", line: "Summarize the chat so far to free up room" }],
};

const moment = (value) => {
  const parsed = Date.parse(value ?? "");
  return Number.isFinite(parsed) ? parsed : null;
};

/** The platform's goal as the row above the composer reads it; null for no goal. */
export function goalView(goal) {
  if (!goal) return null;
  return {
    id: goal.id,
    objective: goal.objective ?? "",
    status: goal.status,
    iteration: goal.iteration ?? 0,
    startedAt: moment(goal.created_at),
    pausedAt: goal.status === "paused" ? moment(goal.updated_at) : null,
  };
}

/** A goal the platform may still take turns for: the only kind that gets a row. */
export function goalIsLive(view) {
  return view !== null && (view.status === "active" || view.status === "paused");
}

export function goalLabel(view) {
  return view.status === "active" ? "Pursuing goal" : "Paused goal";
}

/** A duration as the goal row writes it: `45s`, `3m 5s`, `1h 2m`. */
export function goalDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return minutes > 0 ? t("{hours}h {minutes}m", { hours, minutes }) : t("{hours}h", { hours });
  if (minutes > 0) return seconds > 0 ? t("{minutes}m {seconds}s", { minutes, seconds }) : t("{minutes}m", { minutes });
  return t("{seconds}s", { seconds });
}

/** Whether a send may go ahead of a goal that just started or resumed: once its first turn begins, it stops being active, or the wait runs out. */
export function goalHoldReleased(hold, view, working, now) {
  if (now >= hold.deadline) return true;
  if (!view || view.id !== hold.goalId || view.status !== "active") return true;
  return view.iteration > hold.iteration || (working && now - hold.since > 1500);
}

/** Whether a tool group counts as on: all of its tools for one that can be granted, any of them for one that no longer can. */
export function groupEnabled(group, capabilities) {
  return group.available ? group.ids.every((id) => capabilities.includes(id)) : group.ids.some((id) => capabilities.includes(id));
}

/** The groups a Tools list shows: those that can be granted and those already on, the ones that are on first. */
export function visibleGroups(groups, capabilities) {
  const shown = groups.filter((group) => group.available || group.ids.some((id) => capabilities.includes(id)));
  return [...shown.filter((group) => groupEnabled(group, capabilities)), ...shown.filter((group) => !groupEnabled(group, capabilities))];
}

/**
 * The tool set after one group's switch is flipped, or null when the flip is
 * not allowed: a tool the agent requires cannot be turned off, and a group
 * that can no longer be granted can only be turned off.
 */
export function toggleGroup(group, capabilities, required = []) {
  const turnOn = group.available && !group.ids.every((id) => capabilities.includes(id));
  if (!turnOn && group.ids.some((id) => required.includes(id))) return null;
  if (!group.available && !group.ids.some((id) => capabilities.includes(id))) return null;
  const next = new Set(capabilities);
  for (const id of group.ids) {
    if (turnOn) next.add(id);
    else next.delete(id);
  }
  return [...next];
}

/**
 * The plan that pays for a new cloud chat on this model (`{ provider, name }`), as the composer options say
 * (`paid_by`), or null when AgentSky credit does. The platform decides it; nothing here works out which plan runs
 * which model.
 */
export function payingPlan(model) {
  const paid = model?.paid_by;
  return paid?.payer === "account" && paid.plan ? { provider: paid.plan, name: paid.name ?? null } : null;
}

/**
 * What running `agent` in the cloud costs, as the agent picker's group says
 * it: "uses your ChatGPT plan" when the platform says a plan of the person's
 * pays for the model it would start on (`model`, else the agent's default),
 * otherwise "uses credits".
 */
export function cloudCost(agent, model = null) {
  const models = agent?.models ?? [];
  const runs = model ?? models.find((entry) => entry.id === agent?.defaultModel) ?? models[0] ?? null;
  const plan = payingPlan(runs);
  if (!plan) return t("uses credits");
  return plan.name ? t("uses your {plan} plan", { plan: plan.name }) : t("uses your plan");
}

/**
 * What running an agent on this Mac costs, as its row in the agent picker's "On this Mac" group says it: nothing from
 * AgentSky when the agent's own CLI login pays (the person's Claude or ChatGPT plan), credits when the app is signed
 * in with an API key and routes the agent through its gateway. Parallel to {@link cloudCost}, the "In the cloud" rows.
 */
export function localCost(option) {
  if (option?.billing !== "agentsky" && option?.signInAgent && option.signInAgent !== option.id) {
    return t("your {provider} account", { provider: describeLocalRun({ harness: option.signInAgent }).plan });
  }
  return t(option?.billing === "agentsky" ? "uses credits" : "your own plan, no credits");
}

/** The two groups every agent picker files its rows under, so where each agent runs is never in doubt. */
export const PLACE_GROUPS = { mac: "On this Mac", cloud: "In the cloud" };

/** A picker heading naming where its rows run and who pays for them, once for the whole group: "In the cloud · uses your ChatGPT plan". */
const placeHeading = (place, cost) => `${t(PLACE_GROUPS[place])} · ${cost}`;

/**
 * The new chat's agent picker rows. Who pays is said once, in a heading per place and payer, instead of after every
 * row: this Mac's agents first, then the cloud's under each connected plan, then those on credits. A row keeps a
 * detail only for what its heading cannot say, a Mac agent that is not signed in. `cloud` is the cloud agents with
 * their menu entries (`agentEntries`) in the same order; `chosen` is the cloud choice, whose picked model decides its cost.
 */
export function agentPickerEntries({ local = [], localValue = (opt) => opt.id, localIcon = () => undefined, cloud = [], cloudEntries = [], chosen = null }) {
  const mac = local.map((opt) => ({ value: localValue(opt), name: opt.name, ...(opt.signedIn ? {} : { detail: t("not signed in") }), group: placeHeading("mac", localCost(opt)), icon: localIcon(opt) }));
  const credits = t("uses credits");
  const costs = cloud.map((agent) => cloudCost(agent, agent.agentType === chosen?.agent?.agentType ? chosen.model : null));
  const row = (index) => ({ ...cloudEntries[index], group: placeHeading("cloud", costs[index]) });
  const indexes = cloud.map((_agent, index) => index);
  return [...mac, ...indexes.filter((index) => costs[index] !== credits).map(row), ...indexes.filter((index) => costs[index] === credits).map(row)];
}

/** The value of the agent picker row that opens the whole list. */
export const SHOW_ALL_AGENTS = "show-all-agents";

/** How many cloud agents the short agent picker shows before "Show all". */
export const SHORT_CLOUD_AGENTS = 3;

/**
 * The agent picker as it first opens: this Mac's agents, the chosen agent, the cloud agents picked most recently
 * (`recent`, newest first), filled up in the full list's order to {@link SHORT_CLOUD_AGENTS}, and one "Show all {count}
 * agents" row that keeps the choice, set apart in a group without a heading. A list no longer than the short one plus that row stays whole.
 */
export function shortAgentPicker(entries, { value = "", recent = [], localPrefix = "local:" } = {}) {
  const cloud = entries.filter((entry) => !String(entry.value).startsWith(localPrefix));
  if (cloud.length <= SHORT_CLOUD_AGENTS + 1) return entries;
  const order = [value, ...recent, ...cloud.map((entry) => entry.value)];
  const kept = new Set([...new Set(order.filter((candidate) => cloud.some((entry) => entry.value === candidate)))].slice(0, SHORT_CLOUD_AGENTS));
  const shown = entries.filter((entry) => String(entry.value).startsWith(localPrefix) || kept.has(entry.value));
  return [...shown, { value: SHOW_ALL_AGENTS, name: t("Show all {count} agents", { count: cloud.length }), aside: true, group: "" }];
}

/** The recently picked cloud agents with `agentType` first, at most {@link SHORT_CLOUD_AGENTS}. */
export const withRecentAgent = (recent, agentType) => [agentType, ...(recent ?? []).filter((entry) => entry !== agentType)].slice(0, SHORT_CLOUD_AGENTS);

/** The menu group of curated models once a menu lists catalog models under their makers. */
export const CURATED_MODEL_GROUP = "Recommended";

/** A model's name beside its agent, without the maker the agent's name already says: "Opus 5.5" beside Claude Code, "GPT-6.1 Sol" unchanged. */
export function modelNameBeside(agentName, modelName) {
  const maker = String(agentName ?? "").split(" ")[0];
  const name = String(modelName ?? "");
  return maker && name.startsWith(`${maker} `) && name.length > maker.length + 1 ? name.slice(maker.length + 1) : name;
}

/** A model menu's entries: each model's id and name, its price as detail, and once any model names a group, every model in one, curated models under {@link CURATED_MODEL_GROUP}. */
export function modelEntries(models) {
  const grouped = models.some((model) => model.group);
  return models.map((model) => ({
    value: model.id,
    name: model.name,
    ...(model.price?.text ? { detail: model.price.text } : {}),
    ...(grouped ? { group: model.group ?? CURATED_MODEL_GROUP } : {}),
  }));
}

/** A menu entry's option text: its name, then its detail. */
export const entryText = (entry) => (entry.detail ? `${entry.name} · ${entry.detail}` : entry.name);

/** Menu entries in their groups, in the order each group first appears; null when no entry names a group. */
export function entryGroups(entries) {
  if (!entries.some((entry) => entry.group)) return null;
  return [...new Set(entries.map((entry) => entry.group))].map((group) => ({ group, entries: entries.filter((entry) => entry.group === group) }));
}

/** At most the first group (the recommended models) and the chosen entry when a grouped list is longer than `short`; the list itself otherwise. */
export function shortList(entries, value, short) {
  if (!short || entries.length <= short) return entries;
  const groups = entryGroups(entries);
  if (!groups || groups.length < 2) return entries;
  const first = groups[0].entries;
  const chosen = entries.find((entry) => entry.value === value);
  return chosen && !first.includes(chosen) ? [...first, chosen] : first;
}

/**
 * An agent menu's entries: each agent's name and mark (`iconOf(agent)`), and
 * once any is a saved agent, the engines under "Agents" and saved agents under
 * "Your agents".
 */
export function agentEntries(agents, iconOf = () => undefined) {
  const saved = agents.some((agent) => agent.agentId);
  return agents.map((agent) => ({ value: agent.agentType, name: agent.name, icon: iconOf(agent), ...(saved ? { group: agent.agentId ? "Your agents" : "Agents" } : {}) }));
}

/** Entries that choose an agent and one of its models at once, valued `agentType|llm` and grouped under each agent. */
export function agentModelEntries(agents, iconOf = () => undefined) {
  return agents.flatMap((agent) => modelEntries(agent.models).map((entry, index) => ({ ...entry, value: `${agent.agentType}|${entry.value}`, group: agent.name, icon: iconOf(agent, agent.models[index]) })));
}

/** The agent and model an `agentType|llm` entry names, or null. */
export function agentModelOf(value) {
  const [agentType, llm] = String(value ?? "").split("|");
  return agentType && llm ? { agentType, llm } : null;
}

/**
 * A model's name as a person reads it: the name any offered agent lists it under, else its id in words
 * ("claude-opus-5-5" → "Claude Opus 5.5", "gpt-6.1-sol" → "GPT-6.1 Sol"). Never the raw id.
 */
export function modelDisplayName(id, options = []) {
  const listed = (options ?? []).flatMap((agent) => agent.models ?? []).find((entry) => entry.id === id)?.name;
  if (listed) return listed;
  const words = String(id ?? "").split("/").pop().split(/[-_\s]+/).filter(Boolean);
  const named = [];
  for (const word of words) {
    const last = named.at(-1);
    if (/^\d+(\.\d+)?$/.test(word) && last && /\d$/.test(last) && !last.includes(".")) named[named.length - 1] = `${last}.${word}`;
    else if (/^\d/.test(word) && last && /^(GPT|o)$/i.test(last)) named[named.length - 1] = `${last}-${word}`;
    else named.push(/^gpt$/i.test(word) ? "GPT" : word.charAt(0).toUpperCase() + word.slice(1));
  }
  return named.join(" ") || String(id ?? "");
}

/** The model and thinking-level choices of a chat already started: its agent's models, and the chosen model's levels.
 *  A chat keeps its pickers when its agent or model is not on the new-chat menu, showing what it runs, named in words
 *  (`modelDisplayName`), never by its raw id; an agent that picks its own model in its own account offers only the model
 *  it runs, as on the web. */
export function engineChoices(options, agentType, llm, reasoningEffort, agentName = agentType) {
  if (!options || !agentType || !llm) return null;
  const listed = options.find((entry) => entry.agentType === agentType) ?? null;
  const model = listed?.models.find((entry) => entry.id === llm) ?? { id: llm, name: modelDisplayName(llm, options), efforts: [], defaultEffort: null, plan: null, maker: null, group: null, price: null };
  const models = !listed || (listed.acp && llm !== "harness-default") ? [model] : listed.models.includes(model) ? listed.models : [model, ...listed.models];
  const agent = { ...(listed ?? { agentType, name: agentName }), models };
  const effort = model.efforts.some((entry) => entry.value === reasoningEffort) ? reasoningEffort : model.defaultEffort;
  return { agent, model, effort: model.efforts.length > 0 ? effort : null };
}

/**
 * The agent on this Mac a new chat runs on instead of the cloud when the
 * cloud cannot take it: no credit left and no connected plan paying for the
 * chosen model. The same engine as the cloud choice when it is installed and
 * signed in here, otherwise any signed-in one; null while the cloud can run
 * it or nothing here can.
 */
export function localFallback({ balanceUsd, choice, localOptions = [] }) {
  if (typeof balanceUsd !== "number" || balanceUsd > 0) return null;
  if (choice && payingPlan(choice.model)) return null;
  const ready = localOptions.filter((option) => option.signedIn && option.billing !== "agentsky");
  const engine = String(choice?.agent?.engineType ?? choice?.agent?.agentType ?? "").toLowerCase();
  return ready.find((option) => option.id === engine)?.id ?? ready[0]?.id ?? null;
}

/**
 * With "Only on this Mac" on, the agent on this Mac a new chat runs on: the one picked when it can
 * run, otherwise the first signed-in one; null when none can (the composer then shows the calm
 * cloud-off state and cannot send). With it off, the pick is returned unchanged.
 */
export function macOnlyAgent({ macOnly, localAgent = null, localOptions = [] }) {
  if (macOnly !== true) return localAgent;
  const ready = localOptions.filter((option) => option.signedIn);
  return ready.some((option) => option.id === localAgent) ? localAgent : ready[0]?.id ?? null;
}

/**
 * What "No agent on this Mac" says with the cloud off: where to find the sign-in command when an agent is installed
 * but signed out (picking it shows the command for the CLI this Mac found); with neither installed, only the cloud.
 */
export function noLocalAgentHelp(localOptions = []) {
  return localOptions.length ? "Choose an installed agent to see its sign-in command, or turn on the cloud." : "Turn on the cloud to start a chat.";
}

/**
 * Where a new chat runs before the person picks: on this Mac, on the person's own plan, whenever one of its agents is signed in, unless
 * the person's last pick was the cloud or this Mac's disk is full. An agent whose plan is `spent` gives way to one with allowance left, or to
 * the cloud when `cloudPlan` says a cloud plan still has some. `stored` is that last pick ("cloud" or
 * "local:<agent>"); answers the local agent to use, or null for the cloud. A cloud that cannot be paid for comes back
 * here through `localFallback`.
 */
export function defaultPlace({ stored = null, localOptions = [], diskFull = false, spent = [], cloudPlan = false }) {
  if (stored === "cloud" || diskFull) return null;
  const ready = localOptions.filter((option) => option.signedIn);
  const picked = typeof stored === "string" && stored.startsWith("local:") ? stored.slice("local:".length) : null;
  if (ready.some((option) => option.id === picked)) return picked;
  const withAllowance = ready.filter((option) => !spent.includes(LOCAL_PLAN[option.id]));
  return withAllowance[0]?.id ?? (cloudPlan ? null : ready[0]?.id ?? null);
}

/**
 * The cloud agent a new chat should start on when it lands in the cloud although the person's last pick (`stored`,
 * "local:<agent>") was an agent on this Mac, as a full disk sends it: that same agent when the cloud offers it
 * (`options`) and the cloud choice (`chosen`, an agent type) is another one. Null keeps the cloud choice.
 */
export function cloudFollowsLocalPick({ stored = null, options = [], chosen = null }) {
  const picked = typeof stored === "string" && stored.startsWith("local:") ? stored.slice("local:".length) : null;
  if (!picked || picked === chosen) return null;
  return options.some((option) => option.agentType === picked) ? picked : null;
}

const LOCAL_PLAN = Object.fromEntries(LOCAL_HARNESS_IDS.map((id) => [id, LOCAL_HARNESSES[id].provider]));
const PLAN_ENGINE = { ...Object.fromEntries(LOCAL_HARNESS_IDS.map((id) => [LOCAL_HARNESSES[id].provider, id])), cursor: "cursor" };
const engineOf = (agent) => String(agent.engineType ?? agent.agentType ?? "").toLowerCase();

/**
 * The cloud agent and model a person with no saved choice starts on: the first connected plan with allowance left, on
 * the agent made for it when offered, at that agent's default model when the platform says that plan pays for it
 * (`paid_by`), else its first model the plan pays for. Null when no plan pays for any.
 */
export function planChoice(options = [], plans = [], spent = []) {
  for (const plan of plans) {
    if (spent.includes(plan.provider)) continue;
    const engine = PLAN_ENGINE[plan.provider];
    const agents = [...options].sort((a, b) => Number(engineOf(b) === engine) - Number(engineOf(a) === engine));
    const paid = (entry) => payingPlan(entry)?.provider === plan.provider;
    for (const agent of agents) {
      const models = agent.models ?? [];
      const model = models.find((entry) => entry.id === agent.defaultModel && paid(entry)) ?? models.find(paid);
      if (model) return { agentType: agent.agentType, llm: model.id };
    }
  }
  return null;
}

const LOCAL_EFFORT_NAMES = { minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max", ultra: "Ultra" };

/** Resolved local billing keeps the selected model; unknown billing waits for its catalog. */
export function effectiveLocalEngine(engine, billing) {
  return ["subscription", "agentsky"].includes(billing) ? { model: engine?.model ?? "", effort: engine?.effort ?? "" } : { model: "", effort: "" };
}

/**
 * An agent on this Mac as the engine picker shows it: the models it lists (`[{ id, name, group, efforts: ["low", …] }]`,
 * what the Mac read from the agent), each with its named thinking levels. There is no "Auto" row: the picker always
 * names the model and level a chat runs with (`localEngineSelection`). The list comes from the native CLI for a
 * subscription, or from the platform composer offer for AgentSky billing.
 */
export function localEngineAgent(agentType, name, models) {
  const level = (effort) => ({ value: effort, name: LOCAL_EFFORT_NAMES[effort] ?? effort });
  const listed = (models ?? []).map((model) => ({ id: model.id, name: model.name, ...(model.group ? { group: model.group } : {}), efforts: (model.efforts ?? []).map(level) }));
  return { agentType, name, models: listed };
}

const PREFERRED_EFFORT = "high";

/** The thinking level a model starts at: `wanted` when the model has it, otherwise High, otherwise its first level. */
function startingEffort(model, wanted = "") {
  const efforts = model?.efforts ?? [];
  if (wanted && efforts.includes(wanted)) return wanted;
  return efforts.includes(PREFERRED_EFFORT) ? PREFERRED_EFFORT : efforts[0] ?? "";
}

/**
 * The model and thinking level a chat with an agent on this Mac runs with, always named. `chosen` is what the person
 * picked (empty when nothing); `models` is what the agent lists, its own models first. A pick the list no longer has
 * gives way to the default, unless `keepUnlisted` (a chat already started shows what it runs). The default is the
 * agent's own default when that is one of its listed models (`native`, `{ model, name, effort }`), otherwise its
 * first own model, so each agent opens on its own flagship; the level is the one picked when the model has it, then
 * the agent's own, then High.
 */
export function localEngineSelection({ agentType, chosen, models, native = null, keepUnlisted = false }) {
  const picked = { model: chosen?.model ?? "", effort: chosen?.effort ?? "" };
  if (!models?.length) return picked;
  const listed = models.find((model) => model.id === picked.model);
  if (picked.model && (listed || keepUnlisted)) return { model: picked.model, effort: listed ? startingEffort(listed, picked.effort) : picked.effort };
  const own = models.filter((model) => !model.signInAgent || model.signInAgent === agentType);
  const pool = own.length ? own : models;
  const nativeModel = native ? pool.find((model) => model.id === native.model) ?? pool.find((model) => native.name && model.name === native.name) : null;
  const model = nativeModel ?? pool[0];
  return { model: model.id, effort: startingEffort(model, picked.effort || (nativeModel ? native.effort ?? "" : "")) };
}

/** The native login this selected model reads; changing harness never changes its provider. */
export function localModelSignInAgent(agent, model, detected) {
  if (detected?.[agent]?.billing === "agentsky") return agent;
  return detected?.[agent]?.subscriptionRoutes?.[model]?.signInAgent ?? describeLocalRun({ harness: agent, model }).signInAgent;
}

/** Installed harness availability follows the native login of its saved model. */
export function localAgentOption(agent, name, detected, engine) {
  const native = detected?.[agent];
  if (!native?.installed) return null;
  const model = effectiveLocalEngine(engine, native.billing).model;
  const signInAgent = localModelSignInAgent(agent, model, detected);
  return { id: agent, name, billing: native.billing, signInAgent, signedIn: detected[signInAgent]?.signedIn === true };
}

/** What an agent has done so far with the screen it is using. */
export function screenReachNote(reach) {
  return t("an agent is using it · {screenshots}, {actions}", {
    screenshots: t(reach.screenshots === 1 ? "{count} screenshot" : "{count} screenshots", { count: reach.screenshots }),
    actions: t(reach.actions === 1 ? "{count} action" : "{count} actions", { count: reach.actions }),
  });
}

const RECENT_AGENTS_KEY = "agentsky:recent-cloud-agents";

/** The cloud agents this person picked most recently, newest first; empty when storage is unavailable. */
export function storedRecentAgents() {
  try {
    const stored = JSON.parse(globalThis.localStorage?.getItem(RECENT_AGENTS_KEY) ?? "[]");
    return Array.isArray(stored) ? stored : [];
  } catch { return []; }
}

/** Remembers `agentType` as the most recently picked cloud agent. */
export function storeRecentAgent(agentType) {
  try { globalThis.localStorage?.setItem(RECENT_AGENTS_KEY, JSON.stringify(withRecentAgent(storedRecentAgents(), agentType))); } catch {}
}
