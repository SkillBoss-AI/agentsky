import { RailUpdate } from "./rail-update.mjs";
import { useMacOnlyMode } from "./cloud-state.mjs";
import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Icon, Mark } from "./icons.mjs";
import { Button, Dialog, Field, HoverCard, Input, Notice, RowTrail, SkeletonRows, Textarea, ageLabel, StatePanel } from "./parts.mjs";
import { CHAT_APPS } from "./web-logos.mjs";
import { EngineMark } from "./engine-mark.mjs";
import { showMenu } from "./menu.mjs";
import { navPages, openPage } from "./pages.mjs";
import { openPalette, SearchPalette } from "./palette.mjs";
import { t } from "./i18n.mjs";
import { notify } from "./notices.mjs";
import { knownSkyThread, knowSkyThread, useSkyThread } from "./sky-thread.mjs";
import { ACCOUNT_MENU_LABELS, RAIL_PLACES, SKY_RAIL_ROW, THREAD_ATTENTION_LABELS, THREAD_LIST_COPY, threadHoverCard } from "./web-app-copy.mjs";
import { rowHasNews, splitNeedsYou } from "./web-chat-status.mjs";
import { chatsAt, cloudCopiesOfMacChats, heldOrder, localChatsArchived, localChatsAt, localChatsNeedingYou, needsYouFirst, newestFirst, recentEnoughForNeedsYou, teamSectionRows } from "./rail-scope.mjs";
import { attentionOf, bindThreadHost, chooseWorkspace, currentWorkspace, onRenameRequested, onThreadsChanged, onWorkspaceChanged, onSharedThreadOpened, openTeamThread, openThreadMenu, performCommand, leaveIfArchiveHidden, RenameField } from "./thread-actions.mjs";
import { foldRuns, isGeneratedTitle, runDate, strongestState } from "./web-display-names.mjs";
import { harnessName } from "../../src/shared/local-run.cjs";
import { readableChatTitle, readableNeed } from "./web-notifications.mjs";
import { askRowNeed } from "./web-ask.mjs";
import { requestMessageFocus } from "./message-focus.mjs";
import { waitingLine } from "./local-approvals.mjs";

// The rail is the web's (RAIL_PLACES) without Chats: the Needs you and Chats lists sit right under it, and the Chats
// heading opens the Chats page. Agents, Plugins and Files, nothing else; Connectors and Channels open Plugins. The search palette still opens the Chats page.
const RAIL_PLACE = new Map(RAIL_PLACES.filter((place) => place.key !== "chats").map((place, index) => [place.key, { ...place, index }]));

const peekWatchers = new Set();
let peeking = false;

function setPeek(next) {
  peeking = next;
  peekWatchers.forEach((watch) => watch(next));
}

// The sidebar folded away by the person, kept under the web's key so the choice reads the same on both.
const COLLAPSED_KEY = "agentsky:rail:collapsed";
const collapseWatchers = new Set();
let collapsed = (() => { try { return localStorage.getItem(COLLAPSED_KEY) === "1"; } catch { return false; } })();

function setCollapsed(next) {
  collapsed = next;
  try { localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0"); } catch { /* The choice holds for this run. */ }
  collapseWatchers.forEach((watch) => watch(next));
}

// Whose teammates' chats the rail lists: nobody's ("", until the person picks), everyone's ("all"), or one person's
// user id, chosen from the chat list's filter menu and kept across launches.
const TEAM_PERSON_KEY = "agentsky:rail:team-person";
const teamPersonWatchers = new Set();
let teamPerson = (() => { try { return localStorage.getItem(TEAM_PERSON_KEY) ?? ""; } catch { return ""; } })();

function setTeamPerson(next) {
  teamPerson = next;
  try { localStorage.setItem(TEAM_PERSON_KEY, next); } catch { /* The choice holds for this run. */ }
  teamPersonWatchers.forEach((watch) => watch(next));
}

function useTeamPerson() {
  const [person, setPerson] = useState(teamPerson);
  useEffect(() => { teamPersonWatchers.add(setPerson); return () => { teamPersonWatchers.delete(setPerson); }; }, []);
  return person;
}

/** The people whose chats are in a teammates' list, each once, by name: the choices the filter menu offers. */
export function teamPeople(threads) {
  const people = new Map();
  for (const thread of threads) if (thread.owner?.id && !people.has(thread.owner.id)) people.set(thread.owner.id, { id: thread.owner.id, name: thread.owner.name });
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The teammates' chats the rail lists for a choice: none for "", all for "all" or a person no longer in the list,
 *  else that person's. */
export function teamThreadsFor(threads, person) {
  if (!person) return [];
  if (person === "all" || !threads.some((thread) => thread.owner?.id === person)) return threads;
  return threads.filter((thread) => thread.owner?.id === person);
}

/** Folds the sidebar away or brings it back: the web's ⌘⌥[, its button and the View menu all come here. */
export function toggleRailCollapsed() {
  setCollapsed(!collapsed);
  setPeek(false);
}

/** Whether ⌘⌥[ or its button folds the sidebar away, from the keydown the web listens for. */
export function isRailToggleKey(event) {
  return (event.key === "[" || event.code === "BracketLeft") && event.metaKey && event.altKey && !event.ctrlKey && !event.shiftKey;
}

function onRailToggleKey(event) {
  if (!isRailToggleKey(event)) return;
  event.preventDefault();
  toggleRailCollapsed();
}

/**
 * Whether the person has folded the sidebar away. ⌘⌥[ toggles it, as on the web, and the choice is kept
 * across runs under the web's own key.
 */
export function useRailCollapsed() {
  const [folded, setFolded] = useState(collapsed);
  useEffect(() => {
    collapseWatchers.add(setFolded);
    if (collapseWatchers.size === 1) window.addEventListener("keydown", onRailToggleKey);
    return () => {
      collapseWatchers.delete(setFolded);
      if (collapseWatchers.size === 0) window.removeEventListener("keydown", onRailToggleKey);
    };
  }, []);
  return folded;
}

/** The button beside the traffic lights that brings a folded sidebar back; the web's gutter button, in its words. */
export function RailExpand() {
  return html`<button type="button" class="ui-button rail-expand" data-variant="ghost" data-size="icon-sm" aria-label=${t("Open sidebar")} aria-expanded="false" data-tooltip=${t("Open sidebar (⌘⌥[)")} data-rail-expand onMouseEnter=${() => setPeek(true)} onClick=${toggleRailCollapsed}><${Icon} name="lucide-panel-left" size=${16} /></button>`;
}

/**
 * Whether a sidebar the person folded away is peeking over the page, from hovering its button. Moving off it, Escape,
 * a press outside it, or choosing a place or chat in it puts it away again.
 */
export function useRailPeek() {
  const [open, setOpen] = useState(peeking);
  useEffect(() => {
    peekWatchers.add(setOpen);
    return () => peekWatchers.delete(setOpen);
  }, []);
  useEffect(() => {
    const away = (event) => {
      if (!peeking) return;
      if (!(event.target instanceof Element) || event.target.closest(".rail-expand")) return;
      if (!event.target.closest(".shell > .sidebar") || event.target.closest(".chat-row, .nav-row")) setPeek(false);
    };
    const escape = (event) => { if (peeking && event.key === "Escape") setPeek(false); };
    const moved = (event) => { if (peeking && event.target instanceof Element && !event.target.closest(".shell > .sidebar, .rail-expand")) setPeek(false); };
    document.addEventListener("click", away, true);
    document.addEventListener("keydown", escape);
    document.addEventListener("mouseover", moved);
    return () => {
      document.removeEventListener("click", away, true);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("mouseover", moved);
    };
  }, []);
  return open;
}

/** A row whose title is in the primary ink: something new in it the person has not seen (the shared rule, web-chat-status's rowHasNews). */
const hasNews = rowHasNews;

/** Where a row comes from, as a small icon shown only on hover: every chat sits in one list, so this is the only hint. */
function SourceMark({ icon, tip }) {
  return html`<span class="row-action row-source" role="img" aria-label=${tip} data-tooltip=${tip}><${Icon} name=${icon} size=${14} /></span>`;
}

/** Each hover card row's mark: the agent's provider mark, or the web's lucide glyph for the rest. */
const HOVER_ICONS = { users: "lucide-users", laptop: "lucide-laptop", "message-square": "lucide-message-square" };

/** What a chat row's hover card says, in the web rail's words and order (app-copy's threadHoverCard). */
function chatHoverFacts(chat, agentLabel, need = null) {
  const { meta, rows } = threadHoverCard({ ...chat, updatedLabel: chat.updatedAt ? ageLabel(chat.updatedAt) : null }, agentLabel);
  const shown = rows.filter((row) => !(need && row.kind === "status")).map((row) => ({ ...row, agentType: row.kind === "agent" ? chat.agents?.[0]?.agentType ?? chat.agentType : null }));
  return { title: stripStamp(chat.title), meta, rows: need ? [{ kind: "need", text: need }, ...shown] : shown };
}

/** A rail row's hover card from its own facts, in the chat rows' one look and one time format ("14m"). */
function railHoverFacts({ title, updatedAt = null, need = null, rows = [] }) {
  const { meta } = threadHoverCard({ updatedLabel: updatedAt ? ageLabel(updatedAt) : null }, () => "");
  return { title: stripStamp(title), meta, rows: [...(need ? [{ kind: "need", text: need }] : []), ...rows.filter((row) => row.text)] };
}

const hoverIcon = (row) => (row.kind === "agent" ? html`<${EngineMark} agentType=${row.agentType} size=${18} />` : HOVER_ICONS[row.icon] ? html`<${Icon} name=${HOVER_ICONS[row.icon]} size=${18} />` : null);

/** A row's words on one line: the title and, for a folded routine, a muted fact (its run count or run day). Rows whose titles read the same are not numbered, as Claude Code's sidebar does not; the hover card tells them apart. What a waiting row needs is read out, and shown on hover, never as a second line. */
function RowText({ title, suffix = null, need = null }) {
  const spoken = need ? html`<span class="sr-only">, ${need}</span>` : null;
  return suffix ? html`<span class="row-title"><strong>${title}</strong><span class="row-suffix">· ${suffix}</span>${spoken}</span>` : html`<strong>${title}${spoken}</strong>`;
}

function ChatRow({ chat, selected, state, renaming, onRenamed, onOpen, onWarm, agentLabel, ranAt = null, need = null }) {
  const several = (chat.agentCount ?? 0) > 1;
  const displayTitle = ranAt ?? railTitle(chat.title);
  const button = html`
      <${renaming ? "div" : "button"} type=${renaming ? undefined : "button"} role="option" aria-selected=${selected} aria-label=${several ? `${chat.title}, comparison of ${chat.agentCount} agents` : undefined} class=${`chat-row ${selected ? "is-selected" : ""} ${need ? "has-need" : ""} ${hasNews(state) ? "is-unread" : ""}`}
        onClick=${() => { if (!renaming) onOpen(chat); }}
        onPointerEnter=${() => onWarm(chat)}
        onFocus=${() => onWarm(chat)}
        onDblClick=${() => { if (selected) void performCommand(chat, "rename"); }}
        onContextMenu=${(event) => { event.preventDefault(); void openThreadMenu(chat); }}>
        ${renaming ? html`<${RenameField} chat=${chat} onDone=${onRenamed} />` : html`<${RowText} title=${displayTitle} need=${need} />`}
        ${chat.archived && !renaming ? html`<span class="chat-trailing" data-archived-tag>${t("Archived")}</span>` : renaming ? null : html`<${RowTrail} state=${state} need=${need} />`}
      <//>`;
  return html`
    <div class=${`chat-item ${chat.pinned ? "is-pinned" : ""} ${ranAt ? "is-run" : ""}`} data-chat=${chat.id} data-attention=${state ?? "none"}>
      ${renaming ? button : html`<${HoverCard} facts=${() => chatHoverFacts(chat, agentLabel, need)} icon=${hoverIcon} alongParent>${button}<//>`}
      ${renaming ? null : html`
        <span class="row-actions">
          ${chat.archived ? null : html`<button type="button" class="row-action" aria-label=${chat.pinned ? t("Unpin chat") : t("Pin chat")} data-tooltip=${chat.pinned ? t("Unpin") : t("Pin")} onClick=${() => void performCommand(chat, chat.pinned ? "unpin" : "pin")}><${Icon} name="lucide-pin" size=${14} filled=${chat.pinned} /></button>`}
          <button type="button" class="row-action" aria-label=${t("More options for {title}", { title: chat.title })} data-tooltip=${t("More options")} onClick=${() => void openThreadMenu(chat)}><${Icon} name="lucide-ellipsis" size=${14} /></button>
        </span>
      `}
    </div>
  `;
}

function useArchived(active) {
  const [workspace, setWorkspace] = useState(currentWorkspace);
  const [state, setState] = useState({ workspace: null, rows: null, error: null });
  const generation = useRef(0);
  const mounted = useRef(false);
  const enabled = useRef(active);
  enabled.current = active;
  useEffect(() => onWorkspaceChanged((next) => {
    generation.current++;
    setWorkspace(next);
  }), []);
  const load = useCallback(() => {
    if (!mounted.current || !enabled.current || workspace !== currentWorkspace()) return;
    const request = ++generation.current;
    const current = () => mounted.current && enabled.current && workspace === currentWorkspace() && request === generation.current;
    bridge.threads.archived().then(
      (rows) => { if (current()) setState({ workspace, rows, error: null }); },
      (cause) => { if (current()) setState({ workspace, rows: null, error: cause.message }); },
    );
  }, [workspace]);
  useEffect(() => {
    setState({ workspace, rows: null, error: null });
    if (!active) return undefined;
    mounted.current = true;
    load();
    const stop = onThreadsChanged(load);
    return () => { mounted.current = false; generation.current++; stop(); };
  }, [active, workspace, load]);
  return active && state.workspace === currentWorkspace() ? { ...state, retry: load } : { rows: null, error: null, retry: load };
}

function useTeam(signedIn, filter, authGeneration) {
  const [workspaces, setWorkspaces] = useState(null);
  const [own, setOwn] = useState(null);
  const [workspaceOwner, setWorkspaceOwner] = useState(null);
  const account = useRef({ generation: authGeneration, live: false });
  account.current.generation = authGeneration;
  const [workspace, setWorkspace] = useState(currentWorkspace);
  const [threadState, setThreadState] = useState({ key: null, data: null, error: null, loading: false });
  const loader = useRef(() => {});
  const reads = useRef(0);
  useEffect(() => onWorkspaceChanged(setWorkspace), []);
  const reload = () => bridge.threads.workspaces().then((read) => {
    if (!account.current.live || account.current.generation !== authGeneration) return;
    setWorkspaces(read.workspaces ?? []); setOwn(read.own ?? null); setWorkspaceOwner(authGeneration);
  });
  useEffect(() => {
    if (!signedIn) {
      setWorkspaces(null);
      setOwn(null);
      return undefined;
    }
    account.current.live = true;
    const load = () => reload().catch(() => {});
    load();
    window.addEventListener("focus", load);
    return () => { account.current.live = false; window.removeEventListener("focus", load); };
  }, [signedIn, authGeneration]);
  const knownWorkspaces = signedIn && workspaceOwner === authGeneration ? workspaces : null;
  useEffect(() => {
    if (knownWorkspaces && workspace && !knownWorkspaces.some((entry) => entry.slug === workspace)) chooseWorkspace("");
  }, [knownWorkspaces, workspace]);
  const slug = workspace;
  const key = `${authGeneration}:${slug}:${filter === "needs_you" ? "needs_you" : "active"}`;
  useEffect(() => {
    if (!signedIn) return undefined;
    let current = true;
    const load = (cursor) => {
      const read = ++reads.current;
      const valid = () => current && reads.current === read && slug === currentWorkspace();
      setThreadState((old) => ({ key, data: cursor && old.key === key ? old.data : null, error: null, loading: true }));
      return bridge.threads.team({ workspace: slug || undefined, ...(filter === "needs_you" ? { filter, ...(cursor ? { cursor } : {}) } : {}) }).then((answer) => {
        if (!valid()) return;
        if (filter === "needs_you" && (!Array.isArray(answer?.team) || !(answer.nextCursor === null || typeof answer.nextCursor === "string" && answer.nextCursor.length > 0 && answer.nextCursor.length <= 256))) throw new Error("Chats could not be loaded. Try again.");
        setThreadState((old) => {
          const rows = cursor && old.key === key ? [...(old.data?.team ?? []), ...answer.team] : answer.team;
          const team = rows ? [...new Map(rows.map((row) => [row.id, row])).values()] : rows;
          return { key, data: { ...answer, team }, error: null, loading: false };
        });
      }).catch(() => { if (valid()) setThreadState({ key, data: null, error: t("Chats could not be loaded. Try again."), loading: false }); });
    };
    loader.current = load;
    load();
    const timer = setInterval(() => load(), 60000);
    const stop = onThreadsChanged(() => load());
    const stopShared = bridge.on("threads:shared-changed", () => load());
    const focus = () => load();
    window.addEventListener("focus", focus);
    return () => {
      current = false;
      reads.current++;
      loader.current = () => {};
      clearInterval(timer);
      stop();
      stopShared();
      window.removeEventListener("focus", focus);
    };
  }, [signedIn, slug, key]);
  const state = signedIn && threadState.key === key && slug === currentWorkspace() ? threadState : { data: null, error: null, loading: signedIn };
  return { workspaces: knownWorkspaces ?? [], own: workspaceOwner === authGeneration ? own : null, workspace: slug, choose: chooseWorkspace, reload, threads: state.data, error: state.error, loading: state.loading, retry: () => loader.current(), more: () => loader.current(state.data?.nextCursor) };

}

function useProfile(signedIn) {
  const [profile, setProfile] = useState(undefined);
  useEffect(() => {
    if (!signedIn) { setProfile(null); return undefined; }
    let live = true;
    setProfile(undefined);
    bridge.settings.read().then((read) => { if (live) setProfile({ name: read?.name?.trim() || null, avatarUrl: read?.avatarUrl ?? null }); }, () => { if (live) setProfile(null); });
    return () => { live = false; };
  }, [signedIn]);
  return profile;
}

const WORKSPACE_HUES = [262, 24, 152, 330, 210, 75, 290, 185];

/** A workspace's own color, fixed by its name as the web picks it (workspace-switcher.tsx), so each workspace is told apart at a glance. */
export function workspaceColor(name) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return `oklch(0.6 0.15 ${WORKSPACE_HUES[hash % WORKSPACE_HUES.length]})`;
}

function WorkspaceTile({ name }) {
  return html`<span class="workspace-tile" style=${`background-color:${workspaceColor(name)}`} aria-hidden="true">${(name.trim()[0] ?? "W").toUpperCase()}</span>`;
}

const DISCORD_LOGO = CHAT_APPS.find((entry) => entry.id === "discord")?.src;

function MenuIcon({ name }) {
  if (name === "discord") return html`<span class="account-menu-icon" aria-hidden="true"><img src=${DISCORD_LOGO} width="16" height="16" alt="" /></span>`;
  return html`<span class="account-menu-icon" aria-hidden="true"><${Icon} name=${name} size=${16} stroke=${1.75} /></span>`;
}

function parseInviteEmails(raw) {
  return raw.split(/[\s,;]+/).map((email) => email.trim()).filter((email) => email.includes("@"));
}

/** The workspace menu's rows: every workspace, the current one first and checked, then New workspace. */
function workspaceRows({ workspaces, own, workspace, choose }, onNewWorkspace) {
  const options = [{ slug: "", name: own?.name ?? "Your workspace" }, ...workspaces.map((entry) => ({ slug: entry.slug, name: entry.name }))]
    .sort((a, b) => Number(b.slug === (workspace ?? "")) - Number(a.slug === (workspace ?? "")));
  return [
    ...options.map((option) => {
      const selected = option.slug === (workspace ?? "");
      return {
        label: option.name,
        glyph: html`<${WorkspaceTile} name=${option.name} />`,
        checked: selected,
        attrs: { "data-workspace-option": option.slug || "own", "data-workspace-current": selected ? option.slug || "own" : undefined },
        action: () => { if (!selected) choose(option.slug); },
      };
    }),
    { separator: true },
    { label: t("New workspace"), glyph: html`<${MenuIcon} name="lucide-plus" />`, attrs: { "data-workspace-create": "" }, action: onNewWorkspace },
  ];
}

const HELP_PAGES = [
  { page: "help", label: ACCOUNT_MENU_LABELS.helpCenter, icon: "lucide-life-buoy" },
  { page: "docs", label: ACCOUNT_MENU_LABELS.docs, icon: "lucide-book-open" },
  { page: "changelog", label: ACCOUNT_MENU_LABELS.changelog, icon: "lucide-sparkles" },
  { page: "discord", label: ACCOUNT_MENU_LABELS.feedback, icon: "discord" },
];

/** The account menu the rail's bottom row opens, as the web's (account-menu.tsx): the current workspace, opening
 *  every workspace and New workspace; Help (Help Center, Docs, Changelog and Feedback, in the browser).
 *  Settings sits beside the account in the row itself; billing, members and connections are inside Settings. The Mac
 *  app does not offer itself, as the web does not inside it. */
function accountRows({ team, onNewWorkspace }) {
  const current = team.workspaces.find((entry) => entry.slug === team.workspace) ?? null;
  const currentName = current?.name ?? team.own?.name ?? t("Your workspace");
  return [
    {
      label: currentName,
      glyph: html`<${WorkspaceTile} name=${currentName} />`,
      ariaLabel: `Workspace: ${currentName}. Switch workspace`,
      attrs: { "data-workspace-current": current?.slug ?? "own", "data-workspace-switch": "" },
      submenu: workspaceRows(team, onNewWorkspace),
    },
    { separator: true },
    {
      label: t(ACCOUNT_MENU_LABELS.help),
      glyph: html`<${MenuIcon} name="lucide-circle-help" />`,
      attrs: { "data-account-help": "" },
      submenu: HELP_PAGES.map(({ page, label, icon }) => ({
        label: t(label), glyph: html`<${MenuIcon} name=${icon} />`, attrs: { "data-help-page": page },
        action: () => void bridge.settings.openWeb({ page }).catch(() => {}),
      })),
    },
  ];
}

const FOOTER_REACH = 8;

function nearestFooterControl(row, x, y) {
  let found = null;
  let top = Infinity;
  let bottom = -Infinity;
  for (const element of row.querySelectorAll("[data-footer-control]")) {
    const box = element.getBoundingClientRect();
    top = Math.min(top, box.top);
    bottom = Math.max(bottom, box.bottom);
    const distance = Math.max(box.left - x, x - box.right, 0);
    if (!found || distance < found.distance) found = { control: element.dataset.footerControl, distance };
  }
  if (y < top - FOOTER_REACH || y > bottom + FOOTER_REACH) return null;
  return found && found.distance <= FOOTER_REACH ? found.control : null;
}

/** The rail's bottom row: the account and Settings. The control the pointer reaches, or keyboard focus is on, takes
 *  the row's free width and shows its words; the other folds to its circle. At rest the account shows the person's
 *  name. Plugins has its own row in the rail, so it is not repeated here. */
function RailFooterRow({ account, onSettings }) {
  const [pointer, setPointer] = useState(null);
  const [focused, setFocused] = useState(null);
  const engaged = focused ?? pointer;
  const focus = (control) => ({
    onFocus: (event) => setFocused(event.currentTarget.matches(":focus-visible") ? control : null),
    onBlur: () => setFocused((current) => (current === control ? null : current)),
  });
  const move = (event) => { if (event.pointerType !== "touch") setPointer(nearestFooterControl(event.currentTarget, event.clientX, event.clientY)); };
  const label = (control, text) => html`<span class="footer-label" aria-hidden=${engaged === control ? undefined : "true"}>${text}</span>`;
  return html`
    <div class="rail-footer-row" data-rail-footer-row data-engaged=${engaged ?? undefined} onPointerMove=${move} onPointerLeave=${() => setPointer(null)}>
      ${account(engaged === "settings", focus("account"))}
      <button type="button" class=${`footer-pill ${engaged === "settings" ? "is-engaged" : ""}`} data-footer-control="settings" data-rail-settings
        aria-label=${t(ACCOUNT_MENU_LABELS.settings)} data-tooltip="" onClick=${() => onSettings()} ...${focus("settings")}>
        <${Icon} name="lucide-settings" size=${18} stroke=${1.75} />
        ${label("settings", t(ACCOUNT_MENU_LABELS.settings))}
      </button>
    </div>
  `;
}

/** Names a new workspace and, optionally, invites people to it; switches to it once made. */
function NewWorkspaceDialog({ team, onClose }) {
  const [name, setName] = useState("");
  const [invites, setInvites] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState(null);
  const create = async (event) => {
    event?.preventDefault();
    const label = name.trim();
    if (!label || creating) return;
    setCreating(true);
    setError(null);
    try {
      const { workspace: made } = await bridge.threads.createWorkspace({ name: label });
      const emails = parseInviteEmails(invites);
      if (emails.length) await bridge.members.invite({ slug: made.slug, emails, role: "member" }).catch(() => {});
      await team.reload().catch(() => {});
      team.choose(made.slug);
      onClose();
    } catch (cause) {
      setError(cause?.message ?? "The workspace could not be created. Try again.");
      setCreating(false);
    }
  };
  return html`
    <${Dialog} title=${t("New workspace")} onClose=${creating ? null : onClose}
      footer=${html`
        <${Button} variant="ghost" disabled=${creating} onClick=${onClose}>${t("Cancel")}</${Button}>
        <${Button} data-new-workspace-create disabled=${creating || !name.trim()} onClick=${create}>${creating ? "Creating…" : "Create"}</${Button}>
      `}>
      <form class="settings-stack" data-new-workspace onSubmit=${create}>
        <${Field} label=${t("Name")}>
          <${Input} aria-label=${t("Workspace name")} placeholder=${t("Workspace name")} maxlength="80" value=${name} disabled=${creating}
            inputRef=${(element) => element?.focus()} onInput=${(event) => setName(event.target.value)} />
        </${Field}>
        <${Field} label=${t("Invite people")} hint=${t("Optional. Separate emails with commas.")}>
          <${Textarea} aria-label=${t("Invite people (optional)")} placeholder="alice@example.com, bob@example.com" rows="2" disabled=${creating}
            value=${invites} onInput=${(event) => setInvites(event.target.value)} />
        </${Field}>
        ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
      </form>
    </${Dialog}>
  `;
}

/** Asks before signing out of AgentSky on this Mac; the sign-out confirmation reached from You settings. */
export function SignOutDialog({ onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const pending = useRef(false);
  const signOut = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(false);
    try {
      await bridge.auth.signOut();
      onClose();
    } catch {
      setError(true);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return html`
    <${Dialog} title=${t("Sign out?")} dismissible=${!busy} onClose=${onClose}
      footer=${html`
        <${Button} variant="ghost" disabled=${busy} onClick=${onClose}>${t("Cancel")}</${Button}>
        <${Button} data-sign-out-confirm disabled=${busy} onClick=${signOut}>${busy ? t("Signing out…") : t(ACCOUNT_MENU_LABELS.signOut)}</${Button}>
      `}>
      <p class="quiet wrap">${t("You'll need to sign in again to use AgentSky on this Mac.")}</p>
      ${error ? html`<${Notice} tone="danger" role="alert">${t("Couldn't sign out on this Mac. Try again.")}</${Notice}>` : null}
    </${Dialog}>
  `;
}

function TeamRow({ thread, opening, onOpen, ranAt = null }) {
  const tip = [thread.owner?.name, thread.workspace ? (thread.group === "shared" ? `Shared with you · ${thread.workspace}` : `From ${thread.workspace}`) : thread.group === "shared" ? "Shared with you" : null, thread.mac].filter(Boolean).join(" · ");
  const displayTitle = ranAt ?? railTitle(thread.title);
  const ranOn = ranAt ? null : runStampDay(thread.title);
  const teamNeed = thread.attention === "needs_you" ? railNeed(thread.statusLine) : null;
  const requests = thread.requests ?? [];
  const openRequestMenu = (event) => {
    event.preventDefault();
    void showMenu({ anchor: event.currentTarget.getBoundingClientRect(), label: t("Needs you"), rows: requests.map((request) => ({ label: request.question, action: () => onOpen({ ...thread, ...request, id: thread.id }) })) });
  };
  return html`
    <div class=${`chat-item ${ranAt ? "is-run" : ""}`} data-team-thread=${thread.id} data-group=${thread.group}>
      <${HoverCard} facts=${() => railHoverFacts({ title: thread.title, updatedAt: thread.updatedAt, need: teamNeed, rows: [{ kind: "people", text: tip, icon: "users" }] })} icon=${hoverIcon} alongParent>
      <button type="button" class=${`chat-row team-row ${thread.unread || thread.attention === "needs_you" ? "is-unread" : ""} ${thread.attention === "needs_you" ? "has-need" : ""}`} aria-label=${[displayTitle, ranOn, thread.attention === "needs_you" ? t("Needs you") : null].filter(Boolean).join(", ")} disabled=${opening !== null} onContextMenu=${requests.length ? openRequestMenu : undefined} onClick=${() => onOpen(thread)}>
        <${RowText} title=${displayTitle} suffix=${ranOn} need=${teamNeed} />
        <${RowTrail} state=${opening === thread.id ? "working" : null} need=${teamNeed} />
      </button><//>
      <span class="row-actions">${requests.length > 1 ? html`<button type="button" class="row-action" aria-label=${`${t("Needs you")}: ${thread.title}`} disabled=${opening !== null} onClick=${openRequestMenu}><${Icon} name="lucide-ellipsis" size=${14} /></button>` : html`<${SourceMark} icon="lucide-users" tip=${tip} />`}</span>
    </div>
  `;
}

/** Repeated runs of one automation as one row with their count; pressing it lists each run under its date. It opens by itself when one of its runs is the chat on screen. */
function RunsRow({ runsKey, title, runs, state, current, row, waiting = null, onOpenRun = null }) {
  const [open, setOpen] = useState(current);
  useEffect(() => { if (current) setOpen(true); }, [current]);
  const press = () => {
    if (waiting && onOpenRun && !open) { setOpen(true); onOpenRun(waiting); return; }
    setOpen(!open);
  };
  return html`
    <div class="chat-item" data-runs=${runsKey} data-attention=${state ?? "none"}>
      <button type="button" class=${`chat-row ${hasNews(state) ? "is-unread" : ""}`} aria-expanded=${open} aria-label=${t("{title}, {count} runs", { title: stripStamp(title), count: runs.length })} onClick=${press}>
        <${RowText} title=${stripStamp(title)} suffix=${t("{count} runs", { count: runs.length })} />
        <${RowTrail} state=${state} need=${state === "needs_you" ? t("Needs you") : null} />
      </button>
    </div>
    ${open ? runs.map((run) => row(run, runDate(run))) : null}
  `;
}

/** The chat list's one filter menu: which chats (Active, Needs you, Archived, All), and, in a workspace with
 *  teammates' chats, whose of those are listed: nobody's, everyone's, or one person's. */
export function listMenuRows({ filter, onFilter, team = null }) {
  const rows = THREAD_LIST_COPY.filters.map((entry) => ({ label: t(entry.label), checked: entry.id === filter, attrs: { "data-filter": entry.id }, action: () => onFilter(entry.id) }));
  if (!team) return rows;
  const shown = team.person === "all" || team.people.some((person) => person.id === team.person) ? team.person : team.person ? "all" : "";
  const choice = (id, label) => ({ label, checked: shown === id, indent: true, attrs: { "data-filter-team": id || "none" }, action: () => team.onPerson(id) });
  return [...rows, { separator: true }, { heading: true, label: "Team" }, choice("", t("None")), choice("all", t("All")), ...team.people.map((person) => choice(person.id, person.name))];
}

function ListMenuButton({ filter, onFilter, team = null }) {
  const on = filter !== "active" || Boolean(team?.person);
  const open = async (event) => {
    const trigger = event.currentTarget;
    await showMenu({ anchor: trigger.getBoundingClientRect(), label: t(THREAD_LIST_COPY.filterTip), rows: listMenuRows({ filter, onFilter, team }) });
    if (trigger.isConnected && (!document.activeElement || document.activeElement === document.body || trigger.closest(".chat-list")?.contains(document.activeElement))) trigger.focus({ preventScroll: true });
  };
  return html`
    <button type="button" class=${`rail-filter ${on ? "is-on" : ""}`} aria-haspopup="menu" aria-label=${t(THREAD_LIST_COPY.filterTip)} data-tooltip=${t(THREAD_LIST_COPY.filterTip)} data-list-menu onClick=${open}>
      <${Icon} name="lucide-list-filter" size=${16} />
    </button>
  `;
}

function Heading({ label, action, onPress = null, selected = false }) {
  return html`<h3 class="list-heading list-heading-row">${onPress
    ? html`<button type="button" class="list-heading-link" aria-current=${selected ? "page" : undefined} data-chats-heading onClick=${onPress}>${label}</button>`
    : html`<span>${label}</span>`}${action}</h3>`;
}

export function LocalRenameField({ lc, onDone, onSaved = null }) {
  const [value, setValue] = useState(lc.title ?? "");
  const field = useRef(null);
  const settled = useRef(false);
  useEffect(() => { field.current?.focus(); field.current?.select(); }, []);
  const finish = async (save) => {
    if (settled.current) return;
    settled.current = true;
    if (save && value.trim() && value.trim() !== lc.title) {
      try {
        await bridge.local.rename({ chatId: lc.chatId, title: value.trim() });
        onSaved?.(value.trim());
      } catch (cause) {
        await bridge.threads.alert({ title: "Could not rename this chat", message: cause.message }).catch(() => {});
        settled.current = false;
        field.current?.focus();
        return;
      }
    }
    onDone();
  };
  return html`<input ref=${field} class="rename-field" type="text" aria-label=${t("Chat name")} maxlength="120" value=${value}
    onInput=${(event) => setValue(event.target.value)}
    onClick=${(event) => event.stopPropagation()}
    onKeyDown=${(event) => {
      if (event.key === "Enter") { event.preventDefault(); void finish(true); }
      else if (event.key === "Escape") { event.preventDefault(); void finish(false); }
    }}
    onBlur=${() => finish(true)} />`;
}

function LocalChatRow({ lc, selected, state, onSelect, onDelete, onRefresh, onLift, need = null }) {
  const [renaming, setRenaming] = useState(false);
  const title = lc.title ?? "Local chat";
  const displayTitle = railTitle(title);
  const agentLine = lc.lifted ? "Continued in the cloud" : `${harnessName(lc.agent)} on this Mac`;

  const openMenu = async () => {
    const command = await bridge.local.menu({ chatId: lc.chatId, title }).catch(() => null);
    if (command === "continue-cloud") { onLift(lc.chatId); }
    else if (command === "rename") { setRenaming(true); }
    else if (command === "archive" || command === "unarchive") {
      leaveIfArchiveHidden(lc.chatId, command === "archive");
      notify(t(command === "archive" ? "Chat archived." : "Chat restored."));
      onRefresh();
    }
    else if (command === "sync-off" || command === "sync-on") { notify(t(command === "sync-off" ? "This chat stopped syncing." : "This chat is syncing again.")); }
    else if (command === "delete") {
      try {
        await bridge.local.delete({ chatId: lc.chatId });
        onDelete(lc.chatId);
      } catch (cause) {
        await bridge.threads.alert({ title: "Could not delete this chat", message: cause.message }).catch(() => {});
      }
    }
  };

  const row = html`
      <${renaming ? "div" : "button"} type=${renaming ? undefined : "button"} role="option" aria-selected=${selected}
        class=${`chat-row ${selected ? "is-selected" : ""} ${need ? "has-need" : ""} ${hasNews(state) ? "is-unread" : ""}`}
        onClick=${() => { if (!renaming) onSelect(lc.chatId); }}
        onDblClick=${() => { if (selected) setRenaming(true); }}
        onContextMenu=${(event) => { event.preventDefault(); void openMenu(); }}>
        ${renaming
          ? html`<${LocalRenameField} lc=${lc} onDone=${() => { setRenaming(false); onRefresh(); }} />`
          : html`<${RowText} title=${displayTitle} need=${need} />`}
        ${lc.archivedAt || renaming ? null : html`<${RowTrail} state=${state} need=${need} />`}
      <//>`;
  return html`
    <div class=${`chat-item`} data-local-chat=${lc.chatId} data-attention=${state ?? "none"}>
      ${renaming ? row : html`<${HoverCard} facts=${() => railHoverFacts({ title, updatedAt: lc.updatedAt ?? lc.createdAt, need, rows: [{ kind: "mac", text: agentLine, icon: "laptop" }] })} icon=${hoverIcon} alongParent>${row}<//>`}
      ${lc.archivedAt && !renaming ? html`<span class="chat-trailing" data-archived-tag>${t("Archived")}</span>` : null}
      ${renaming ? null : html`
        <span class="row-actions">
          <${SourceMark} icon="lucide-laptop" tip=${agentLine} />
          <button type="button" class="row-action" aria-label=${t("More options for {title}", { title })} data-tooltip=${t("More options")}
            onClick=${(event) => { event.stopPropagation(); void openMenu(); }}><${Icon} name="lucide-ellipsis" size=${14} /></button>
        </span>
      `}
    </div>
  `;
}

/** The update as the main process reports it, kept current while a surface is mounted: `{ ready, restarting, failure }`. */
export function useUpdateState() {
  const [state, setState] = useState({ ready: null, restarting: false, failure: null });
  useEffect(() => {
    let current = true;
    let changed = false;
    const stopReady = bridge.on("update:ready", (event) => {
      changed = true;
      setState((old) => ({ ...old, ready: event?.version ?? "" }));
    });
    const stopState = bridge.on("update:state", (next) => {
      changed = true;
      setState(next);
    });
    bridge.app.updateState().then((read) => { if (current && !changed && read) setState(read); }, () => {});
    return () => { current = false; stopReady(); stopState(); };
  }, []);
  return state;
}

/** The downloaded update waiting for restart, kept current while a surface is mounted. */
export function useUpdateReady() {
  return useUpdateState().ready;
}

const stamp = (value) => (typeof value === "number" ? value : Date.parse(value ?? "") || 0);

const RUN_STAMP_RE = /\s+[—–-]\s+\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?$/;

/** Removes a trailing run-stamp suffix like " — 2026-10-10T16:00" from a thread title. */
export function stripStamp(title) {
  if (!title) return title;
  if (isGeneratedTitle(title)) return t("New chat");
  const stripped = title.replace(RUN_STAMP_RE, "");
  return stripped || title;
}

/** A row's title: the title the chat was given, else the first sentence of what was asked, a URL read as its host, cut at a word past `max`. */
export function railTitle(title, max = 80) {
  const shown = stripStamp(title);
  return readableChatTitle(shown, max) ?? shown;
}

/** What a Needs you row says is needed under its title, from the platform's status line; a plain wait when it says nothing more. */
export function railNeed(line, failed = false) {
  return askRowNeed(typeof line === "string" ? line : null, failed, (said) => readableNeed(said, (word, values) => t(word, values))?.text ?? null, (word) => t(word));
}

/** What a chat on this Mac waits on, under Needs you: the command it asks to run, else what its reply asked. */
export function localNeed(lc) {
  return typeof lc.waitingFor === "string" ? waitingLine(lc.waitingFor, t, 48) : railNeed(lc.needsYou);
}

/** The day a routine run's title is stamped with ("Oct 30"), so runs of one routine can be told apart once the stamp is stripped; null without a stamp. */
export function runStampDay(title) {
  const found = typeof title === "string" ? RUN_STAMP_RE.exec(title) : null;
  if (!found) return null;
  const iso = found[0].replace(/^\s+[—–-]\s+/, "");
  const at = new Date(iso.endsWith("Z") ? iso : `${iso}Z`);
  return Number.isNaN(at.getTime()) ? null : at.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Merges the account's chats and the chats on this Mac, newest first, keeping each list's own order. */
/** A folded row's mark: needs you, failed or working shows; a run that merely finished unread does not, since each automatic run would light it. */
export function foldedState(states) {
  return strongestState(states.filter((state) => state !== "done")) ?? (states.includes("failed") ? "failed" : null);
}

/** The run that speaks for a routine's folded row: its newest. A routine runs again and again, so a later run replaces
 *  what an earlier one asked or where it stopped; an hourly routine with one failure two days ago does not still need you. */
export function newestRun(runs) {
  const at = (run) => stamp(run.updatedAt ?? run.createdAt);
  return runs.reduce((best, run) => (at(run) > at(best) ? run : best), runs[0]);
}

/** A routine's folded row: needs you or failed only from its newest run, working while any run works, and otherwise nothing. */
export function routineState(states, newest) {
  if (newest === "needs_you" || newest === "failed") return newest;
  return states.includes("working") ? "working" : null;
}

/** A meeting follow-up is a chat the meetings plugin started (its id opens `meeting-`), whatever folder it ran in. */
const MEETING_FOLLOW_UP = /^meeting-/;

/** The Mac's meeting follow-ups folded into one row, placed by the newest of them, so they don't fill Recents one by one. */
export function foldMeetingFollowUps(locals, title) {
  const meetings = locals.filter((lc) => MEETING_FOLLOW_UP.test(String(lc.chatId ?? "")) && !lc.archivedAt);
  if (meetings.length < 2) return locals;
  const rest = locals.filter((lc) => !meetings.includes(lc));
  const updatedAt = Math.max(...meetings.map((lc) => stamp(lc.updatedAt)));
  const group = { runsKey: "local:meeting-follow-ups", title, localRuns: meetings, updatedAt, needsYou: meetings.some((lc) => lc.needsYou) ? true : null };
  const at = rest.findIndex((lc) => stamp(lc.updatedAt) < updatedAt);
  return at < 0 ? [...rest, group] : [...rest.slice(0, at), group, ...rest.slice(at)];
}

function interleave(chats, locals) {
  const out = [];
  let a = 0;
  let b = 0;
  while (a < chats.length || b < locals.length) {
    if (b >= locals.length || (a < chats.length && stamp(chats[a].updatedAt) >= stamp(locals[b].updatedAt))) out.push(chats[a++]);
    else out.push(locals[b++]);
  }
  return out;
}

/** Rows the chat list draws at first, and adds whenever the reader nears its end. A long-lived account has thousands of
 *  chats, and drawing every row made each list refresh rebuild all of them. */
const LIST_PAGE = 50;
const LIST_AHEAD_PX = 800;

/** How many of `total` rows to draw: a page at a time, never fewer than `atLeast`. */
function useListWindow(total, atLeast) {
  const [shown, setShown] = useState(LIST_PAGE);
  const [sentinel, setSentinel] = useState(null);
  const count = typeof IntersectionObserver === "undefined" ? total : Math.min(total, Math.max(shown, atLeast));
  useEffect(() => {
    if (!sentinel) return undefined;
    // Rebuilt after every page so a sentinel that is still in range asks again.
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setShown((current) => Math.max(current, count) + LIST_PAGE);
    }, { root: sentinel.closest(".rail-scroll"), rootMargin: `0px 0px ${LIST_AHEAD_PX}px 0px` });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sentinel, count]);
  return { count, sentinel: count < total ? html`<div ref=${setSentinel} aria-hidden="true" data-list-more></div>` : null };
}

/** The left column, drawn as the web's rail: New chat and the places, the pinned chats under Pinned, every other chat as a plain one-line row in one Recents list (cloud, this Mac and teammates' alike), and the account row with Settings. */
export function Sidebar({ page, onPage, chats, chatsError, chatsErrorSaid = false, selected, unread, working, agentName = (chat) => chat.agentType, modelName = (chat) => chat.llm, onSelect, onWarm = () => {}, onWarmPage = () => {}, onNew, onSettings, onRefresh = () => {}, onAdopt = () => {}, auth, localChats, localChatState = {}, onLocalDelete = () => {}, onLocalRefresh = () => {}, onLocalLift = () => {} }) {
  const railHover = useRef(false);
  const shownOrder = useRef(new Map());
  const [, redrawRail] = useState(0);
  const entryKey = (entry) => entry.id ?? entry.chatId ?? entry.runsKey;
  const update = useUpdateState();
  const [filter, setFilter] = useState("active");
  useEffect(() => {
    const showArchived = () => setFilter("archived");
    window.addEventListener("agentsky:show-archived", showArchived);
    return () => window.removeEventListener("agentsky:show-archived", showArchived);
  }, []);
  const [teamExpanded, setTeamExpanded] = useState(false);
  const [renaming, setRenaming] = useState(null);
  const skyThread = useSkyThread(auth.signedIn === true, currentWorkspace());
  const skySelected = Boolean(skyThread && !page && selected === skyThread);
  const openSky = async () => {
    // A Sky thread already known opens at once; the platform still makes sure of Sky's home behind it.
    const known = knownSkyThread(currentWorkspace());
    if (known) openHit({ id: known, label: SKY_RAIL_ROW.label });
    const thread = await bridge.sky.open().catch(() => null);
    if (known && (!thread || thread === known)) return;
    // Sky's home moved while the known thread showed: follow it only if the person is still there.
    if (known && live.current.selected !== known) { knowSkyThread(thread, currentWorkspace()); return; }
    if (!thread) {
      notify(t(SKY_RAIL_ROW.failed), { tone: "danger" });
      return;
    }
    knowSkyThread(thread, currentWorkspace());
    openHit({ id: thread, label: SKY_RAIL_ROW.label });
  };
  const waiting = filter === "needs_you";
  const archived = useArchived((filter === "all" || filter === "archived") && auth.signedIn === true);
  const team = useTeam(auth.signedIn === true, filter, auth.generation);
  const live = useRef({ selected, page, filter });
  live.current = { selected, page, filter };

  useEffect(() => bindThreadHost({ refresh: onRefresh, leave: onNew, adopt: onAdopt, selected: () => (live.current.page ? null : live.current.selected), filter: () => live.current.filter }), [onRefresh, onNew, onAdopt]);
  useEffect(() => onRenameRequested(setRenaming), []);

  const onMac = cloudCopiesOfMacChats(localChats);
  const listed = waiting ? [] : newestFirst(chatsAt(filter, chats, archived.rows).filter((chat) => chat.id !== skyThread && !onMac.has(chat.id)));
  const open = (chat) => {
    if (chat.archived || !(chats ?? []).some((entry) => entry.id === chat.id)) onAdopt(chat);
    else onSelect(chat.id);
  };
  const openHit = (hit) => {
    requestMessageFocus(hit.id, hit.messageId);
    const known = (chats ?? []).find((chat) => chat.id === hit.id) ?? (archived.rows ?? []).find((chat) => chat.id === hit.id);
    open(known ?? { id: hit.id, title: hit.label, agentType: "", llm: "", agentCount: 1, updatedAt: new Date().toISOString(), working: false, statusLine: null, sessionId: null, pinned: false, archived: filter === "archived", attention: null, agents: [] });
  };
  const move = (event) => {
    if (event.defaultPrevented || event.target instanceof HTMLInputElement || event.target.closest?.(".menu-layer, [aria-haspopup]") || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    event.preventDefault();
    if (waiting) {
      const buttons = [...event.currentTarget.querySelectorAll(".team-row")];
      const at = buttons.indexOf(document.activeElement);
      buttons[Math.max(0, Math.min(buttons.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
      return;
    }
    const at = listed.findIndex((chat) => chat.id === selected);
    const next = listed[Math.min(listed.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)))];
    if (!next) return;
    open(next);
    const list = event.currentTarget;
    requestAnimationFrame(() => list.querySelector(`[data-chat="${CSS.escape(next.id)}"] .chat-row`)?.focus());
  };
  // "Claude Code · Opus 5", as the web rail's card names one agent; a blind seat is listed under its display name.
  const agentLabel = (agent) => (agent.blind ? agent.agentType || "Hidden until the vote" : `${agentName(agent)} · ${modelName(agent)}`);
  const stateOf = (chat) => attentionOf(chat, { working: working.has(chat.id), unread: unread.has(chat.id), current: !page && chat.id === selected });
  const row = (chat, ranAt = null, needs = false) => {
    const current = !page && chat.id === selected;
    return html`<${ChatRow} key=${chat.id} chat=${chat} selected=${current} state=${stateOf(chat)} ranAt=${ranAt}
      need=${needs ? railNeed(chat.statusLine, stateOf(chat) === "failed") : null}
      renaming=${renaming === chat.id} onRenamed=${() => setRenaming(null)} onOpen=${open} onWarm=${onWarm} agentLabel=${agentLabel} />`;
  };
  const chatEntry = (entry, needs = false) => {
    if (!entry.runs) return row(entry, null, needs);
    const newest = newestRun(entry.runs);
    const state = routineState(entry.runs.map(stateOf), stateOf(newest));
    const waiting = state === "needs_you" || state === "failed" ? newest : null;
    return html`<${RunsRow} key=${entry.runsKey} ...${entry} state=${state} waiting=${waiting} onOpenRun=${open} current=${!page && entry.runs.some((run) => run.id === selected)} row=${row} />`;
  };
  const archivedLoading = auth.signedIn === true && archived.rows === null && !archived.error;
  const chatsLoading = chats === null && !chatsError;
  const loading = waiting ? team.loading : filter === "archived" ? archivedLoading : chatsLoading || (filter === "all" && archivedLoading);
  const error = waiting ? team.error : filter === "archived" ? archived.error : chatsError ?? (filter === "all" ? archived.error : null);
  const person = useTeamPerson();
  const teamChats = filter !== "archived" ? (team.threads?.team ?? []).filter((thread) => thread.id !== skyThread) : [];
  const filterButton = html`<${ListMenuButton} filter=${filter} onFilter=${setFilter} team=${teamChats.length ? { person, people: teamPeople(teamChats), onPerson: setTeamPerson } : null} />`;
  useEffect(() => setTeamExpanded(false), [team.workspace]);
  const [opening, setOpening] = useState(null);
  const [openedShared, setOpenedShared] = useState(() => new Set());
  useEffect(() => onSharedThreadOpened((sessionId) => setOpenedShared((current) => new Set(current).add(sessionId))), []);
  const openTeam = async (thread) => {
    setOpening(thread.id);
    await openTeamThread(thread);
    setOpening(null);
  };
  // Pinned chats under their own heading, then one Recents list, newest first: this account's chats and the chats on
  // this Mac interleaved by when they last changed. Teammates' threads follow under the workspace's name and threads
  // shared with the person under "Shared with me", the headings the web rail uses.
  const merged = filter !== "archived";
  const locals = !merged ? localChatsArchived(localChats) : waiting ? localChatsNeedingYou(localChats) : localChatsAt(localChats, selected, { archived: filter === "all" });
  const teamThreads = merged ? (team.threads?.team ?? []).filter((thread) => thread.id !== skyThread).map((thread) => ({ ...thread, group: "team" })) : [];
  const sharedThreads = merged && !waiting ? (team.threads?.shared ?? []).filter((thread) => thread.id !== skyThread).map((thread) => ({ ...thread, group: "shared", unread: thread.unread === true && !openedShared.has(thread.id) })) : [];
  const teamRows = [...teamThreads, ...sharedThreads];
  const shownLocals = foldMeetingFollowUps(locals, t("Meeting follow-ups"));
  // The same (row, ranAt, needs) shape as `row`, since RunsRow calls either with a run and its date.
  const localRow = (lc, _ranAt = null, needs = false) => html`<${LocalChatRow} key=${lc.chatId} lc=${lc} selected=${selected === lc.chatId} state=${localChatState[lc.chatId] ?? null} onSelect=${onSelect} onDelete=${onLocalDelete} onRefresh=${onLocalRefresh} onLift=${onLocalLift}
    need=${needs ? localNeed(lc) : null} />`;
  const localEntry = (entry, needs = false) => (entry.localRuns
    ? html`<${RunsRow} key=${entry.runsKey} ...${entry} runs=${entry.localRuns} state=${foldedState(entry.localRuns.map((lc) => localChatState[lc.chatId] ?? null))} current=${entry.localRuns.some((lc) => lc.chatId === selected)} row=${localRow} />`
    : localRow(entry, null, needs));
  const isPinned = (chat) => chat.pinned && !chat.archived;
  const sectioned = filter === "active";
  const chatNeedsYou = (chat) => stateOf(chat) === "needs_you";
  const entryWaits = (entry) => (entry.localRuns ? entry.needsYou === true : entry.chatId ? entry.needsYou === true || typeof entry.waitingFor === "string" : entry.runs ? chatNeedsYou(newestRun(entry.runs)) : chatNeedsYou(entry));
  const entryChanged = (entry) => (entry.runs ? Math.max(0, ...entry.runs.map((run) => stamp(run.updatedAt))) : stamp(entry.updatedAt ?? entry.createdAt));
  const entryNeedsYou = (entry) => entryWaits(entry) && recentEnoughForNeedsYou(entryChanged(entry));
  const pinned = merged ? listed.filter(isPinned).filter((chat) => !sectioned || !entryNeedsYou(chat)) : [];
  const recents = interleave(foldRuns(listed.filter((chat) => !isPinned(chat) || (sectioned && entryNeedsYou(chat)))), shownLocals);
  const unpinned = sectioned ? recents : needsYouFirst(recents);
  const { needsYou: needsYouEntries, chats: chatEntries } = splitNeedsYou(unpinned, (entry) => sectioned && entryNeedsYou(entry));
  // While the pointer is over the list the rows hold their places (heldOrder); they take their new order once it leaves.
  const order = (list, name) => {
    if (!railHover.current) { shownOrder.current.set(name, list.map(entryKey)); return list; }
    return heldOrder(list, entryKey, shownOrder.current.get(name));
  };
  const renderEntry = (entry, needs = false) => (entry.chatId || entry.localRuns ? localEntry(entry, needs) : chatEntry(entry, needs));
  const myRows = merged ? order(chatEntries, "chats").map((entry) => renderEntry(entry)) : interleave(foldRuns(listed), shownLocals).map((entry) => (entry.chatId || entry.localRuns ? localEntry(entry) : chatEntry(entry)));
  const teamRow = (thread, ranAt = null) => html`<${TeamRow} key=${`team:${thread.id}`} thread=${thread} opening=${opening} onOpen=${openTeam} ranAt=${ranAt} />`;
  const teamEntry = (entry) => (entry.runs
    ? html`<${RunsRow} key=${`team:${entry.runsKey}`} ...${entry} state=${entry.runs.some((run) => run.attention === "needs_you") ? "needs_you" : null} current=${false} row=${teamRow} />`
    : teamRow(entry));
  const teamLabel = team.threads?.workspace?.name ?? team.workspaces.find((entry) => entry.slug === team.workspace)?.name ?? t("Team");
  const listedTeam = waiting ? teamThreads : teamThreadsFor(teamThreads, person);
  const groupedOnly = !waiting && merged && myRows.length === 0 && (listedTeam.length > 0 || sharedThreads.length > 0);
  const teamList = teamSectionRows(waiting ? listedTeam : foldRuns(listedTeam), teamExpanded || waiting);
  const teamSection = listedTeam.length > 0 ? [
    ...(waiting ? [] : [html`<${Heading} key="heading:team" label=${teamLabel} action=${groupedOnly && !pinned.length ? filterButton : null} />`]),
    ...teamList.shown.map(teamEntry),
    ...(teamList.more && !waiting ? [html`<${Button} key="team:see-all" size="sm" variant="ghost" aria-expanded=${teamExpanded} data-team-see-all onClick=${() => setTeamExpanded(!teamExpanded)}>${t(teamExpanded ? "Show fewer" : "See all")}<//>`] : []),
  ] : [];
  const sharedSection = sharedThreads.length > 0 ? [html`<${Heading} key="heading:shared" label=${t("Shared with me")} action=${groupedOnly && !pinned.length && !listedTeam.length ? filterButton : null} />`, ...sharedThreads.map((thread) => html`<${TeamRow} key=${`shared:${thread.id}`} thread=${thread} opening=${opening} onOpen=${openTeam} />`)] : [];
  const allRows = merged ? [...myRows, ...teamSection, ...sharedSection] : myRows;
  const listWindow = useListWindow(allRows.length, allRows.findIndex((entry) => entry.key === selected || entry.props?.runs?.some((run) => (run.id ?? run.chatId) === selected)) + LIST_PAGE);
  const rows = allRows.slice(0, listWindow.count);
  const empty = listed.length === 0 && locals.length === 0 && teamRows.length === 0;
  const places = navPages().filter((entry) => RAIL_PLACE.has(entry.id)).sort((a, b) => RAIL_PLACE.get(a.id).index - RAIL_PLACE.get(b.id).index);
  const paletteRows = merged
    ? [...pinned, ...needsYouFirst(interleave(listed.filter((chat) => !isPinned(chat)), locals))].map((entry) => (entry.chatId ? { kind: "local", lc: entry } : { kind: "chat", chat: entry })).concat(teamThreads.map((thread) => ({ kind: "team", thread })))
    : listed.map((chat) => ({ kind: "chat", chat }));
  const paletteAction = ({ key, section, page, payload, web }) => {
    if (key === "new-chat") onNew();
    else if (key === "settings") onSettings();
    else if (section) onSettings(section);
    else if (web) void bridge.settings.openWeb({ page: web }).catch(() => {});
    else if (page) openPage(page, payload ?? null);
    else onPage(key);
  };
  const profile = useProfile(auth.signedIn === true);
  const name = profile?.name ?? auth.email ?? "Account";
  const accountKnown = profile !== undefined;
  const [accountOpen, setAccountOpen] = useState(false);
  const [dialog, setDialog] = useState(null);
  const lastClosed = useRef({ menu: null, at: 0 });
  // A press on the button that opened a menu closes it (the menu hears the press first); the click that follows must not
  // open it again.
  const openMenu = async (which, event, menu) => {
    if (lastClosed.current.menu === which && Date.now() - lastClosed.current.at < 300) return;
    const anchor = event.currentTarget.getBoundingClientRect();
    setAccountOpen(true);
    await showMenu({ anchor, ...menu });
    setAccountOpen(false);
    lastClosed.current = { menu: which, at: Date.now() };
  };
  const openAccount = (event) => {
    void openMenu("account", event, {
      width: 256,
      label: t("Account menu for {name}", { name }),
      rows: accountRows({ team, onNewWorkspace: () => setDialog("new-workspace") }),
    });
  };
  const workspaceName = team.workspaces.find((entry) => entry.slug === team.workspace)?.name ?? null;

  return html`
    <nav class="sidebar" aria-label=${t("Chats")}>
      <div class="sidebar-top">
        <span class="sidebar-top-space"></span>
        <button type="button" class="rail-icon" aria-label=${t("Search chats and commands")} data-tooltip=${t("Search chats or run a command (⌘K)")} data-thread-search-trigger onClick=${openPalette}><${Icon} name="lucide-search" size=${16} /></button>
        <button type="button" class="rail-icon" aria-label=${t("Collapse sidebar")} data-tooltip=${t("Collapse sidebar")} data-rail-collapse onClick=${() => setCollapsed(true)}><${Icon} name="lucide-panel-left" size=${16} /></button>
      </div>
      <div class="rail-scroll" style=${`--rail-nav-rows: ${places.length + 1}`}>
        <div class="sidebar-nav" role="navigation" aria-label=${t("Main navigation")}>
          <button type="button" class="nav-row nav-new" data-new-chat aria-label=${t("New chat")} data-tooltip=${t("New chat")} onClick=${onNew}>
            <${Icon} name="lucide-square-pen" size=${16} stroke=${2} /><span>${t("New chat")}</span>
          </button>
          ${places.map((entry) => html`
            <button type="button" key=${entry.id} class=${`nav-row ${page === entry.id ? "is-selected" : ""}`} aria-current=${page === entry.id ? "page" : undefined} onPointerEnter=${() => onWarmPage(entry.id)} onFocus=${() => onWarmPage(entry.id)} onClick=${() => onPage(entry.id)}>
              <${Icon} name=${RAIL_PLACE.get(entry.id).icon} size=${16} stroke=${1.5} /><span>${t(RAIL_PLACE.get(entry.id).label)}</span>
            </button>
          `)}
        </div>
        <div class="chat-list" role="listbox" aria-label=${filter === "archived" ? t("Archived chats") : t("Chats")} onKeyDown=${move} onPointerEnter=${() => { railHover.current = true; }} onPointerLeave=${() => { railHover.current = false; redrawRail((count) => count + 1); }}>
          <div class="chat-item sky-chat" data-fixed-sky>
            <button type="button" class=${`chat-row ${skySelected ? "is-selected" : ""}`} role="option" aria-selected=${skySelected} aria-label=${SKY_RAIL_ROW.label} data-tooltip=${t("Your assistant: hand off anything and it follows up")} data-sky-row onClick=${() => void openSky()}>
              <span class="sky-row-mark"><${Mark} size=${16} /></span><${RowText} title=${SKY_RAIL_ROW.label} />
            </button>
          </div>
          ${needsYouEntries.length ? html`<${Heading} label=${t("Needs you")} />${order(needsYouEntries, "needs").map((entry) => renderEntry(entry, true))}` : null}
          ${pinned.length ? html`<${Heading} label=${t("Pinned")} action=${filterButton} />${pinned.map((chat) => row(chat))}` : null}
          ${groupedOnly || (pinned.length && rows.length === 0) ? null : html`<${Heading} label=${waiting ? t(THREAD_ATTENTION_LABELS.needs_you) : filter === "archived" ? t("Archived") : t("Chats")} onPress=${waiting || filter === "archived" ? null : () => onPage("chats")} selected=${page === "chats"} action=${pinned.length ? null : filterButton} />`}
          ${rows}
          ${listWindow.sentinel}
          ${loading ? html`<${SkeletonRows} class="rail-skeleton" rows=${4} label=${t("Loading chats")} />` : null}
          ${error && !(chatsErrorSaid && error === chatsError) ? html`<p class="alert rail-note" role="alert">${error} <${Button} size="sm" variant="ghost" data-rail-retry onClick=${waiting ? team.retry : chatsError ? onRefresh : archived.retry}>${t("Try again")}</${Button}></p>` : null}
          ${waiting && team.threads?.nextCursor && !loading ? html`<${Button} size="sm" variant="ghost" onClick=${team.more}>${t("Show more")}</${Button}>` : null}
          ${!loading && !error && empty ? html`<p class="rail-note">${t(waiting ? THREAD_LIST_COPY.emptyNeedsYou : filter === "archived" ? THREAD_LIST_COPY.emptyArchived : THREAD_LIST_COPY.empty)}</p>` : null}
        </div>
      </div>
      ${update.ready !== null || update.restarting || update.failure || update.required ? html`<${RailUpdate} version=${update.ready} restarting=${update.restarting} failure=${update.failure} required=${update.required ?? null} />` : null}
      <${SearchPalette} rows=${paletteRows} filter=${filter} selected=${page ? null : selected} working=${working} signedIn=${auth.signedIn === true} authGeneration=${auth.generation} ownerUserId=${auth.userId} ownerCredentialId=${auth.localCredentialId}
        workspace=${workspaceName} onChat=${open} onLocal=${onSelect} onHit=${openHit} onTeam=${openTeam} onAction=${paletteAction} />
      <div class="rail-footer">
        ${dialog === "new-workspace" ? html`<${NewWorkspaceDialog} team=${team} onClose=${() => setDialog(null)} />` : null}
        <${RailFooterRow} onSettings=${onSettings} account=${(folded, focus) => html`
          <button type="button" class=${`account ${accountOpen ? "is-open" : ""} ${folded ? "is-folded" : ""}`} data-footer-control="account" aria-haspopup="menu" aria-expanded=${accountOpen} aria-label=${t("Account menu for {name}", { name })} data-tooltip=${auth.email ?? name} onClick=${openAccount} ...${focus}>
            <span class="account-face">${!accountKnown ? html`<span class="account-badge" aria-hidden="true"></span>` : profile?.avatarUrl
              ? html`<img class="account-avatar" src=${profile.avatarUrl} alt="" referrerpolicy="no-referrer" />`
              : html`<span class="account-badge">${name.slice(0, 1).toUpperCase()}</span>`}</span>
            <span class="account-name" aria-hidden=${folded ? "true" : undefined}>${accountKnown ? html`${name}${workspaceName ? html`<span class="account-workspace"> · ${workspaceName}</span>` : null}` : html`<span class="skeleton-bar" data-short role="status" aria-label=${t("Loading")}></span>`}</span>
          </button>`} />
      </div>
    </nav>
  `;
}
