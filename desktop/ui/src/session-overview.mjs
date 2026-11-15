import { html, useCallback, useEffect, useMemo, useState } from "htm/preact/standalone";
import { useArtifactList } from "./artifacts.mjs";
import * as bridge from "./bridge.mjs";
import { isBlindChat } from "./comparison-result-model.mjs";
import { useLocalBranch } from "./local-branch.mjs";
import { registerDockTab, registerOverviewOpener } from "./dock.mjs";
import { OVERVIEW } from "./dock-model.mjs";
import { t } from "./i18n.mjs";
import { Icon } from "./icons.mjs";
import { notify } from "./notices.mjs";
import { openPage } from "./pages.mjs";
import { Avatar, Button, SkeletonRows, StatePanel } from "./parts.mjs";
import { ResourceItem } from "./resource-item.mjs";
import { OVERVIEW_REFRESH_MS, hasRunningRun, localEnvironment, readOverview, revealConversationCard, settingsPage, toggleExpanded } from "./session-overview-model.mjs";
import { harnessName } from "./task-story-model.mjs";
import { displayEntry } from "./web-display-map.mjs";
import { CONTEXT_NEARLY_FULL, OVERVIEW_COPY, artifactsSection, overviewPeople, overviewSpend, overviewView, readOrder, withArtifactsSection } from "./web-session-overview.mjs";

// The people of each chat's overview as last read, for the avatars in the panel's header beside the title.
const peopleOf = new Map();
const peopleWatchers = new Set();
function publishPeople(chatId, overview) {
  const people = overviewPeople(overview);
  if (JSON.stringify(peopleOf.get(chatId) ?? []) === JSON.stringify(people)) return;
  peopleOf.set(chatId, people);
  peopleWatchers.forEach((watch) => watch());
}

/** The Session's people as avatars after the overview's title, only when more than one person is in it. */
function OverviewPeople({ chatId }) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const watch = () => redraw((count) => count + 1);
    peopleWatchers.add(watch);
    return () => peopleWatchers.delete(watch);
  }, []);
  const people = peopleOf.get(chatId) ?? [];
  if (people.length < 2) return null;
  return html`<span class="overview-people" role="img" aria-label=${t(OVERVIEW_COPY.people, { count: people.length })} data-overview-people>${people.slice(0, 4).map((person) => html`<${Avatar} key=${person.id} seed=${person.id} name=${person.name} size=${20} />`)}</span>`;
}

function Mark({ mark }) {
  return html`<span class="overview-mark" data-overview-mark=${mark.kind} data-tone=${mark.tone}>${mark.label}</span>`;
}

function OverviewRow({ row, onOpen, onStop, stopping }) {
  const stop = row.mark?.kind === "stop" && row.stop;
  const body = html`
    <${Icon} name=${row.icon} size=${16} />
    <span class="overview-text"><strong>${row.title}</strong>${row.detail ? html`<span>${row.detail}</span>` : null}</span>
    ${row.mark && !stop ? html`<${Mark} mark=${row.mark} />` : null}
  `;
  return html`<${ResourceItem} class="overview-row" data-overview-row=${row.id}>
    ${row.open
      ? html`<button type="button" class="row" data-tooltip-overflow=${row.detail ? `${row.title} · ${row.detail}` : row.title} onClick=${() => onOpen(row)}>${body}</button>`
      : html`<div class="row">${body}</div>`}
    ${stop ? html`<${Button} variant="secondary" size="sm" class="overview-stop" data-overview-mark="stop" disabled=${stopping} onClick=${() => onStop(row)}><${Icon} name="stop" size=${12} />${row.mark.label}</${Button}>` : null}
  </${ResourceItem}>`;
}

function Section({ section, expanded, onToggle, onOpen, onStop, stopping }) {
  const heading = `overview-${section.id}`;
  return html`<section class="overview-section" data-overview-section=${section.id} aria-labelledby=${heading}>
    <h3 id=${heading}>${section.title}</h3>
    ${section.rows.length ? html`<ul class="overview-rows">${section.rows.map((row) => html`<${OverviewRow} key=${row.id} row=${row} onOpen=${onOpen} onStop=${onStop} stopping=${stopping === row.id} />`)}</ul>` : null}
    ${section.collapsed ? html`<p class="overview-collapsed" data-overview-collapsed>${section.collapsed}</p>` : null}
    ${section.more > 0 || expanded ? html`<${Button} variant="ghost" size="sm" class="overview-more" data-overview-more aria-expanded=${expanded ? "true" : "false"} onClick=${onToggle}>${expanded ? t(OVERVIEW_COPY.less) : t(OVERVIEW_COPY.more, { count: section.more })}</${Button}>` : null}
  </section>`;
}

/**
 * The right panel's one page for a conversation, as Claude Code's session panel: what needs the person, where the work
 * happens, what it produced and changed, and what runs in the background, in the five sections of the one overview
 * operation, with what it spent as one quiet line at the foot, and every result the chat saved under Artifacts. A row
 * opens its detail view, the card in the conversation, the result, or the page that settles it (`navigation`, the
 * panel's own). A chat with no cloud Session (one that runs on this Mac) has no overview to read: it shows where its
 * agent works and what it saved.
 */
export function SessionOverview({ chat, active = true, navigation }) {
  const sessionId = chat?.sessionId && !chat.local ? chat.sessionId : null;
  const [loaded, setLoaded] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [expanded, setExpanded] = useState([]);
  const [now, setNow] = useState(() => Date.now());
  const [stopping, setStopping] = useState(null);

  useEffect(() => {
    if (!sessionId || !active) return undefined;
    let live = true;
    const order = readOrder();
    const read = () => {
      const turn = order.issue();
      return bridge.workspace.overview({ sessionId }).then((answer) => {
        const overview = readOverview(answer);
        if (!overview) throw new Error("unavailable");
        if (live && order.accept(turn)) { setLoaded({ sessionId, overview }); setFailed(false); }
      }).catch(() => { if (live && order.accept(turn)) setFailed(true); });
    };
    void read();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void read(); }, OVERVIEW_REFRESH_MS);
    return () => { live = false; clearInterval(timer); };
  }, [sessionId, active, attempt]);

  const overview = loaded && loaded.sessionId === sessionId ? loaded.overview : null;
  useEffect(() => { if (chat?.id) publishPeople(chat.id, overview); }, [chat?.id, overview]);
  const spend = useMemo(() => overviewSpend(overview, t), [overview]);
  const running = hasRunningRun(overview);
  useEffect(() => {
    if (!running || !active) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running, active]);

  const branch = useLocalBranch(chat, active);
  const local = useMemo(() => (chat?.local ? localEnvironment(chat.localMeta, { engine: harnessName, t, branch }) : null), [chat?.local, chat?.localMeta?.agent, chat?.localMeta?.folder, branch]);
  const saved = useArtifactList(chat?.id);
  const sections = useMemo(() => withArtifactsSection(local ? [local] : overviewView(overview, { expanded, now, t, engine: harnessName }), artifactsSection(saved, { expanded, t })), [local, overview, expanded, now, saved]);
  const onOpen = useCallback((row) => navigation.open(row.open, row.title), [navigation]);
  const onStop = useCallback((row) => {
    setStopping(row.id);
    bridge.sessions.stopRun({ sessionId: row.stop.session_id, runId: row.stop.run_id })
      .then((answer) => { if (!answer?.ok) throw new Error("refused"); setAttempt((value) => value + 1); })
      .catch(() => notify("That run could not be stopped. Try again.", { tone: "danger" }))
      .finally(() => setStopping(null));
  }, []);

  if (sessionId && !overview) {
    return html`<div class="session-overview" data-session-overview>
      ${failed
        ? html`<${StatePanel} kind="error" title=${t(OVERVIEW_COPY.failed)} action=${html`<${Button} variant="secondary" size="sm" onClick=${() => { setFailed(false); setAttempt((value) => value + 1); }}>${t(OVERVIEW_COPY.retry)}</${Button}>`} />`
        : html`<${SkeletonRows} rows=${6} label=${t(OVERVIEW_COPY.loading)} data-overview-loading />`}
    </div>`;
  }
  return html`<div class="session-overview" data-session-overview>
    ${overview?.context_percent !== undefined && overview.context_percent >= CONTEXT_NEARLY_FULL ? html`<p class="overview-context" data-overview-context role="status">${t(OVERVIEW_COPY.context, { percent: overview.context_percent })}</p>` : null}
    ${sections.length === 0 ? html`<${StatePanel} kind="empty" title=${t(OVERVIEW_COPY.empty)} />` : null}
    ${sections.map((section) => html`<${Section} key=${section.id} section=${section} expanded=${expanded.includes(section.id)}
      onToggle=${() => setExpanded((current) => toggleExpanded(current, section.id))} onOpen=${onOpen} onStop=${onStop} stopping=${stopping} />`)}
    ${spend ? html`<p class="overview-spend"><button type="button" class="link" data-overview-spend onClick=${() => navigation.open(spend.open)}>${spend.label}</button></p>` : null}
  </div>`;
}

registerOverviewOpener((open) => {
  if (open?.to === "conversation") return revealConversationCard(open.message_id);
  const page = settingsPage(open);
  if (!page) return false;
  openPage(...page);
  return true;
});

const OVERVIEW_VIEW = displayEntry(`view.${OVERVIEW}`);
registerDockTab({ id: OVERVIEW, order: 0, title: t(OVERVIEW_VIEW.label), icon: OVERVIEW_VIEW.icon, flush: true, headerAside: (context) => (context.chat ? html`<${OverviewPeople} chatId=${context.chat.id} />` : null), available: ({ chat }) => Boolean(chat) && !isBlindChat(chat), render: (context) => html`<${SessionOverview} key=${context.chat.id} chat=${context.chat} active=${context.active} navigation=${context.navigation} />` });
