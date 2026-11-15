/**
 * Which controls a composer has, where, and whether they are live, as data: one answer for the new chat and the
 * open chat, on this Mac, in the cloud or in a Market experience. The composers build an input from their state and
 * map control ids to elements; the card draws what the plan names in each slot. Neither decides on its own which
 * control a kind of chat gets, so a new chat and an open chat on the same agent carry the same controls in the same
 * places, and a rule about one control is written once, here.
 *
 * The plan is shared: this file is copied to the Mac by desktop/ui/scripts/sync-web-composer-plan.js, and no framework
 * reads it but the two that draw it (React on the web, Preact on the Mac).
 *
 * The layout is Claude Code's, the same for every chat: the card holds +, the words, the microphone and Send, and one
 * quiet row under the card names where the agent works, then what runs it. A new chat chooses its folder from the + menu
 * (`chooseFolder`); a chat on this Mac, new or open, names its folder first under the card, as Claude Code does. Slots: `menu` (the rows under +), `extra`
 * (chips between the words and the card's controls), `start` (the row under the card, left: where the agent works)
 * and `end` (that row, right: what runs it, last the permission mode: on this Mac, or a cloud chat's, new or open). Each control is
 * `{ id, slot, disabled, reason }` in display order; `reason` is the English line a disabled control's tooltip says.
 * `capabilities` says how words and files may come in (`attach` from the + menu, `paste`, `drop`, `dictate`); when
 * `paste` or `drop` is off, `fileNote` says why. `fileMentions` is whether "@" also offers the chat's files: an open
 * chat in the cloud (its running computer's folder), a chat on this Mac new or open (the folder it works in), never a new cloud chat, and on the web
 * never a chat whose words go to a Mac. `locked` is whether the engine menus are held, with the engine
 * control's reason.
 *
 * The + menu holds, besides Attach file and the folder, the chat's modes and what it may use, each only on a chat where
 * it works: Goal (`goal`) and Plan mode (`planMode`) on every cloud chat and every chat on this Mac, and Plugins
 * (`openPlugins` on the Mac, `plugins` on the web) on a cloud chat only. An agent on this Mac runs with the plugins its
 * own CLI installed (`sky setup plugins`), not the workspace's choice for a chat, which only a cloud session reads, so
 * a Plugins row on a chat on this Mac would switch nothing.
 */

/** The slots of the card and the row under it, in the order they are drawn. */
export const COMPOSER_SLOTS = ["menu", "extra", "start", "end"] as const;

/** A slot of the card. */
export type ComposerSlot = (typeof COMPOSER_SLOTS)[number];

/** One control a composer has. */
export type ComposerControl = { id: string; slot: ComposerSlot; disabled: boolean; reason: string | null };

/** Where a composer stands, and what it has around it. Absent fields take the value of an ordinary composer. */
export type ComposerPlanInput = {
  stage?: "new" | "open"; place?: "local" | "cloud" | "experience" | "web";
  readOnly?: boolean; running?: boolean; sending?: boolean; busy?: boolean; saving?: boolean;
  signedIn?: boolean; cloud?: boolean; cloudOptions?: "loading" | "error" | "ready"; chosen?: boolean;
  local?: { loading?: boolean; error?: string | null; billing?: string | null } | null;
  compare?: number; browser?: boolean; screenLent?: boolean; liveProject?: boolean;
  screenReach?: boolean; choices?: boolean; sky?: boolean; belowCard?: boolean;
  disabled?: boolean; modeSaving?: boolean; attachable?: boolean; planning?: boolean; goalAvailable?: boolean; goalMode?: boolean; plugins?: boolean; extraRows?: number;
  macTarget?: boolean; cloudPermission?: boolean;
};

/** The answer for one composer. */
export type ComposerPlan = {
  stage: "new" | "open" | undefined; place: ComposerPlanInput["place"]; attachments: "cloud" | "paths" | "kept" | "none" | "web";
  composer: boolean; controls: ComposerControl[]; capabilities: { attach: boolean; paste: boolean; drop: boolean; dictate: boolean };
  fileNote: string | null; vault: boolean; picks: boolean; mentions: boolean; fileMentions: boolean; planMode: boolean; goal: boolean;
  sendDisabled: boolean | "staged"; locked: boolean; privateComparison: boolean; handoff: boolean;
  addMenu: boolean; menu: string[]; start: string[]; extra: string[]; end: string[]; below: string[];
};

/** Why a web composer whose words go to a chat on the person's Mac takes no files: the Mac cannot reach a file in this browser. */
/** Why a Market experience's composer takes no files: it starts from words alone. */
export const EXPERIENCE_FILES = "This experience starts from words alone. Choose another agent to add files.";

export const WEB_MAC_FILES = "Add files in AgentSky for Mac. A file in this browser cannot reach a chat that runs on your Mac.";

const SENDING = "Wait for the current message to finish sending.";
const SAVING = "Wait for the chat settings to finish saving.";
const REPLYING = "Wait for the reply to finish.";
const MODELS_LOADING = "Loading models…";
const GOAL_ONLY = "A goal is words only; leave goal mode first.";
const DISABLED = "This composer is not taking changes right now.";
const MODE_SAVING = "Wait for the chat settings to finish saving.";

/**
 * A cloud chat's two permission modes, in the order its picker lists them: Ask holds each tool call for the person's
 * approval, Allow all lets the agent's own setting decide. `detail` is the picker's tooltip.
 */
export const CLOUD_PERMISSION_MODES: readonly CloudPermissionMode[] = [
  { id: "ask", label: "Ask each time", detail: "The agent asks you before each tool call." },
  { id: "allow", label: "Allow all", detail: "The agent uses its tools without asking, unless the agent itself is set to ask." },
];

/** One of a cloud chat's permission modes, as its picker names it. */
export type CloudPermissionMode = { id: "ask" | "allow"; label: string; detail: string };

/** Where a composer's files go: the platform's store, this Mac's paths, kept for another agent, or nowhere. */
export function composerAttachments({ stage, place }: Pick<ComposerPlanInput, "stage" | "place">): ComposerPlan["attachments"] {
  if (place === "experience") return "kept";
  if (place === "local") return "paths";
  return stage === "new" || stage === "open" ? "cloud" : "none";
}

/**
 * The plan for one composer.
 *
 * `stage` is "new" or "open"; `place` is "local" (this Mac), "cloud" or "experience" (a Market experience). The rest
 * is what the chat has around it: `readOnly` (an open chat continued elsewhere: the thread shows its reader footer,
 * so the plan has no composer at all), `running`, `sending`, `busy` and `saving` (the turn, the send, the shell and
 * the engine write in flight), `signedIn`, `cloud` (false when Only on this Mac is on), `cloudOptions` (how the
 * cloud's agent list stands: "loading", "error", "ready"), `chosen` (a cloud agent picked), `local` (the agent on
 * this Mac: `loading`, `error`, `billing`), `compare` (agents compared), `browser` (a browser lent), `screenLent`,
 * `liveProject` (a folder on this Mac lent to a cloud chat), `screenReach` (the screen in use), `choices` (an open
 * cloud chat with an engine to choose), `sky` (Sky's own chat), `belowCard` (the Arena under the new chat) and
 * `cloudPermission` (a cloud chat whose owner may choose its permission mode: an open chat's runtime, or every agent a
 * new chat starts, can ask before each tool call and the native approval rollout is on; the web takes it too). A new
 * chat's choice is held while its first message sends, an open chat's while a reply runs.
 */
export function composerPlan(input: ComposerPlanInput = {}): ComposerPlan {
  if (input.place === "web") return webComposerPlan(input);
  const {
    stage, place,
    readOnly = false, running = false, sending = false, busy = false, saving = false,
    signedIn = true, cloud = true, cloudOptions = "ready", chosen = true,
    local = null, compare = 0, browser = false, screenLent = false, liveProject = false,
    screenReach = false, choices = true, sky = false, belowCard = false, cloudPermission = false,
  } = input;
  const isNew = stage === "new";
  const isLocal = place === "local";
  const isCloud = place === "cloud";
  const isExperience = place === "experience";
  const working = running || busy || sending;
  const attachments = composerAttachments({ stage, place });
  const privateComparison = isNew && isCloud && compare > 0 && (browser || screenLent || liveProject);
  const loadingModels = isLocal && Boolean(local?.loading);
  const held = isNew ? (sending ? SENDING : null) : saving ? SAVING : working ? REPLYING : null;
  const engineHeld = held ?? (loadingModels ? MODELS_LOADING : null);
  const locked = Boolean(engineHeld);
  const attach = (attachments === "cloud" || attachments === "paths") && !readOnly;

  const shown = !(readOnly && !isNew);
  const plan: ComposerPlan = {
    stage, place, attachments, addMenu: false, menu: [], start: [], extra: [], end: [], below: [],
    composer: shown,
    controls: [],
    capabilities: { attach, paste: attach, drop: attach, dictate: true },
    fileNote: isExperience ? EXPERIENCE_FILES : null,
    vault: isNew && isCloud, picks: isCloud && shown, mentions: isCloud && !isNew && shown, fileMentions: ((isCloud && !isNew) || isLocal) && shown,
    planMode: (isCloud || isLocal) && shown, goal: (isCloud || isLocal) && shown && (isNew ? (isLocal || signedIn) && !belowCard : true),
    sendDisabled: isExperience ? "staged" : isNew && isCloud ? privateComparison || !cloud : false,
    locked, privateComparison,
    handoff: !isNew && !sky && !readOnly,
  };
  for (const slot of COMPOSER_SLOTS) plan[slot] = [];
  if (!plan.composer) return plan;

  const add = (slot: ComposerSlot, id: string, reason: string | null = held) => {
    plan.controls.push({ id, slot, disabled: Boolean(reason), reason: reason ?? null });
    plan[slot].push(id);
  };
  // The standard composer: + (whose file row says why it is off) and the agent picker, the experience as its agent;
  // choosing another agent there leaves the experience.
  if (isExperience) {
    add("end", "engine");
    return plan;
  }
  if (isNew && (isLocal || isCloud)) add("menu", "chooseFolder", held);
  if (isCloud) add("menu", "openPlugins", null);
  if (!isNew && screenReach) add("menu", "stopScreen", null);
  // A new cloud chat lends this Mac's browser by default (owner decision 2026-11-11); only an open chat started without one offers it.
  if (isCloud && cloud && !isNew) add("menu", "lendBrowser", null);
  if (isLocal) add("start", "folder", null);
  else if (isNew) { add("start", "project"); add("start", "plugins"); }
  else { add("start", "plugins", null); add("start", "liveFolder", null); }
  if (!isNew) add("start", "screenReach", null);
  if (isNew && isCloud) {
    add("extra", "comparedChips");
    if (cloudOptions === "loading" && cloud) add("end", "loadingAgents", null);
  }
  if (isNew || choices) add("end", "engine", engineHeld);
  if (isNew && isCloud && chosen) add("end", "compare");
  if (isLocal || (isCloud && cloudPermission)) add("end", "permission");
  return plan;
}

/**
 * The hosts that hold a conversation and write in the one composer. `chat` is a chat, a new chat or Sky; the others
 * write a message with a target: a side chat's question, a document's discussion, a comment on a page or a diff line,
 * a pull request review, a browser annotation.
 */
export type ComposerHost = "chat" | "side_chat" | "discussion" | "page_comment" | "diff_comment" | "review" | "annotation";

/** One send a host offers in Send's place. `empty`: it may go without words. Labels are English; the caller translates. */
export type ComposerSendVerb = { id: string; label: string; empty?: boolean };

/** What a host's composer has besides the words: whether it names a target above them, and whether it chooses an agent. */
export const COMPOSER_HOSTS: Readonly<Record<ComposerHost, { target: boolean; choices: boolean }>> = {
  chat: { target: false, choices: true },
  side_chat: { target: false, choices: false },
  discussion: { target: true, choices: false },
  page_comment: { target: true, choices: false },
  diff_comment: { target: true, choices: false },
  review: { target: true, choices: false },
  annotation: { target: true, choices: false },
};

/**
 * The sends a host offers, in order: Return gives the first, ⌘/Ctrl Return the second. Null for a chat, which has the
 * one Send. `busy` (a discussion saving), `replying` (a discussion reply), `editing` (an annotation reopened, which only
 * saves), `content` (an annotation with a picture or an adjustment, which may go without words) and `sendFirst` (an
 * annotation whose default is to send at once) shape the answer.
 */
export function composerSendVerbs(host: ComposerHost, state: { busy?: boolean; replying?: boolean; editing?: boolean; content?: boolean; sendFirst?: boolean } = {}): ComposerSendVerb[] | null {
  switch (host) {
    case "chat": return null;
    case "side_chat": return [{ id: "ask", label: "Ask" }];
    case "discussion": return [{ id: "add", label: state.busy ? "Saving…" : state.replying ? "Send reply" : "Add comment" }];
    case "page_comment":
    case "diff_comment": return [{ id: "comment", label: "Comment" }];
    case "review": return [{ id: "COMMENT", label: "Comment" }, { id: "APPROVE", label: "Approve", empty: true }, { id: "REQUEST_CHANGES", label: "Request changes" }];
    case "annotation": {
      const empty = Boolean(state.content);
      if (state.editing) return [{ id: "save", label: "Save", empty }];
      const add = { id: "add", label: "Add", empty };
      const send = { id: "send", label: "Send", empty };
      return state.sendFirst ? [send, add] : [add, send];
    }
  }
}

/** {@link composerSendVerbs} with each label in `translate`'s language; empty for a chat. */
export function composerVerbsIn(host: ComposerHost, translate: (english: string) => string, state: Parameters<typeof composerSendVerbs>[1] = {}): ComposerSendVerb[] {
  return (composerSendVerbs(host, state) ?? []).map((verb) => ({ ...verb, label: translate(verb.label) }));
}

/** One control of a plan: whether it is drawn, and if so whether it is disabled and why. */
export function controlState(plan: ComposerPlan, id: string): { on: boolean; disabled: boolean; reason: string | null } {
  const control = plan.controls.find((entry) => entry.id === id);
  return control ? { on: true, disabled: control.disabled, reason: control.reason } : { on: false, disabled: false, reason: null };
}

/**
 * The web's card: its Add menu's rows, what the caller supplied and whether each is live. `macTarget` is a composer
 * whose words go to a chat on the person's Mac (a new chat opened there, or a chat that runs there): it takes no
 * files by any entrance, Attach file stays in the menu disabled, and `fileNote` says why. `cloudPermission` puts the
 * chat's permission picker at the end of its options, a new chat's or an open one's, held like the other choices while
 * the composer is disabled (a new chat's first send) or a reply runs.
 */
function webComposerPlan({ stage, readOnly = false, disabled = false, running = false, modeSaving = false, attachable = false, planning = true, goalAvailable = false, goalMode = false, plugins = true, extraRows = 0, macTarget = false, cloudPermission = false }: ComposerPlanInput): ComposerPlan {
  const files = !readOnly && !macTarget;
  const plan: ComposerPlan = {
    stage, place: "web", attachments: "web", addMenu: false, menu: [], start: [], extra: [], end: [], below: [],
    composer: true, controls: [], capabilities: { attach: files && attachable, paste: files, drop: files, dictate: !disabled && !readOnly },
    fileNote: macTarget && !readOnly ? WEB_MAC_FILES : null, vault: false, picks: false, mentions: false, fileMentions: stage === "open" && !readOnly && !macTarget, planMode: planning, goal: goalAvailable,
    sendDisabled: false, locked: false, privateComparison: false, handoff: false,
  };
  if (readOnly) return plan;
  const add = (id: string, reason: string | null) => {
    plan.controls.push({ id, slot: "menu", disabled: Boolean(reason), reason });
    plan.menu.push(id);
  };
  if (attachable) add("attachFile", macTarget ? WEB_MAC_FILES : goalMode ? GOAL_ONLY : null);
  if (goalAvailable) add("goal", goalMode ? GOAL_ONLY : null);
  if (planning) add("planMode", disabled ? DISABLED : running ? REPLYING : modeSaving ? MODE_SAVING : null);
  if (plugins) add("plugins", null);
  plan.addMenu = planning || attachable || goalAvailable || plugins || extraRows > 0;
  if (cloudPermission) {
    const reason = disabled ? DISABLED : running ? REPLYING : null;
    plan.controls.push({ id: "permission", slot: "end", disabled: Boolean(reason), reason });
    plan.end.push("permission");
  }
  return plan;
}

/**
 * Whether Send can send. `sending` is a send already on its way, `holding` a goal's opening turn, `held` anything
 * else that stops this composer sending now. In goal mode the words are the goal, so there must be words, the goal
 * must not be busy, and no file may be staged.
 */
export function composerCanSend({ hasContent, hasText, sendDisabled = false, sending = false, holding = false, held = false, goalMode = false, goalBusy = false, blockedByFiles = false }: { hasContent: boolean; hasText: boolean; sendDisabled?: boolean; sending?: boolean; holding?: boolean; held?: boolean; goalMode?: boolean; goalBusy?: boolean; blockedByFiles?: boolean }): boolean {
  return !held && !sendDisabled && hasContent && !sending && !holding && !(goalMode && (!hasText || goalBusy)) && !blockedByFiles;
}

/** Whether the one action slot is Stop: something runs that can be stopped, and nothing waits to be sent. */
export function composerShowsStop({ stoppable, running, hasContent, holding = false }: { stoppable: boolean; running: boolean; hasContent: boolean; holding?: boolean }): boolean {
  return stoppable && running && !hasContent && !holding;
}

/** Where one staged file's upload stands, as its tile draws it. */
export type AttachmentTilePhase = "staged" | "uploading" | "done" | "failed";

/**
 * What one staged file's tile shows. A file starts uploading the moment it is picked: `uploading` dims the tile under
 * a bar along its bottom edge; `done` fills the bar and fades the dimming away, so the finished tile is the plain
 * file; `failed` keeps the dimming and puts Retry on the tile. `staged` is a file nothing uploads (kept for another
 * agent, or a chat on this Mac). `face` is what fills the tile: its picture, its name, or, for a picture whose preview
 * is still being read, nothing yet, so the tile never flashes from its name to its picture.
 */
export function attachmentTileState({ uploading = false, percent = null, failed = false, uploaded = false, picture = false, previewing = false }: { uploading?: boolean; percent?: number | null; failed?: boolean; uploaded?: boolean; picture?: boolean; previewing?: boolean }): { phase: AttachmentTilePhase; percent: number | null; face: "picture" | "name" | "blank" } {
  const phase: AttachmentTilePhase = uploading ? "uploading" : uploaded ? "done" : failed ? "failed" : "staged";
  const shown = phase === "uploading" ? Math.max(0, Math.min(100, Math.round(percent ?? 0))) : phase === "done" ? 100 : null;
  return { phase, percent: shown, face: picture ? "picture" : previewing ? "blank" : "name" };
}
