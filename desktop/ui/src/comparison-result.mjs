import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { EngineMark } from "./engine-mark.mjs";
import { activeDuration, emptyThread, mergeHistory } from "./thread.mjs";
import { Button, Table } from "./parts.mjs";
import { showMenu } from "./menu.mjs";
import { Icon } from "./icons.mjs";
import { formatElapsed, formatTokens, formatUsd } from "./cost-readout.mjs";
import { t } from "./i18n.mjs";
import { MatchComments } from "./vote-sheet.mjs";
import { resultPicture } from "./result-picture.mjs";
import { captureRequestedResult } from "./result-capture.mjs";
import { barScale, CHART_COLORS, chargedParts, choiceLabel, communityRows, costBasis, costText, endedInError, entryStatus, headerMeta, X_INTENT } from "./comparison-result-model.mjs";

/** Each agent's live state in a comparison, `{ [sessionId]: status }`, from its column and then its stream. */
export function useSeatStatuses(columns) {
  const [statuses, setStatuses] = useState({});
  const ids = (columns ?? []).map((column) => column.sessionId).join(",");
  useEffect(() => {
    if (!columns?.length) return undefined;
    setStatuses((known) => ({ ...known, ...Object.fromEntries(columns.map((column) => [column.sessionId, column.status])) }));
    return bridge.on("session:event", ({ sessionId, event }) => {
      if (!columns.some((column) => column.sessionId === sessionId)) return;
      if (event.type === "session.status_running") setStatuses((known) => ({ ...known, [sessionId]: "running" }));
      if (event.type === "session.status_idle") setStatuses((known) => ({ ...known, [sessionId]: "idle" }));
    });
  }, [ids, columns]);
  return statuses;
}

/** Returns `{ facts, retry }` for the current sessions and statuses. Each fact
 * holds totals, receipts, activeMs and endedInError where read, loadState
 * (ready or error), and ran (whether history records work, absent if unread).
 * Missing facts are loading. Retry repeats the reads for the current set. */
export function useSeatFacts(columns, statuses) {
  const [read, setRead] = useState({ key: null, facts: {} });
  const [attempt, setAttempt] = useState(0);
  const key = (columns ?? []).map((column) => `${column.sessionId}:${statuses[column.sessionId] ?? column.status}`).join(",");
  const requestKey = `${key}:${attempt}`;
  useEffect(() => {
    let live = true;
    setRead({ key: requestKey, facts: {} });
    for (const { sessionId } of columns ?? []) {
      if (!sessionId) continue;
      Promise.allSettled([
        Promise.resolve().then(() => bridge.transcript.sessionCost({ sessionId })),
        Promise.resolve().then(() => bridge.transcript.turnReceipts({ sessionId })),
        Promise.resolve().then(() => bridge.sessions.history({ id: sessionId })).then(({ events, session }) => ({
          activeMs: activeDuration(mergeHistory(emptyThread(), events, session)),
          endedInError: endedInError(events),
          ran: events.some((event) => event.type === "session.status_running" || /^agent\./.test(event.type ?? "")),
        })),
      ]).then(([cost, receipts, history]) => {
        if (!live) return;
        const fact = {
          loadState: [cost, receipts, history].some((result) => result.status === "rejected") ? "error" : "ready",
          totals: cost.status === "fulfilled" ? cost.value : null,
          receipts: receipts.status === "fulfilled" ? receipts.value : null,
          ...(history.status === "fulfilled" ? history.value : {}),
        };
        setRead((current) => current.key === requestKey ? { ...current, facts: { ...current.facts, [sessionId]: fact } } : current);
      });
    }
    return () => { live = false; };
  }, [requestKey]);
  return { facts: read.key === requestKey ? read.facts : {}, retry: () => setAttempt((value) => value + 1) };
}

/** A comparison's match as `arena:match` reads it once it is decided, for the verdict and the community split; null for a thread that is no match or still waits on its vote. */
export function useDecidedMatch(chat) {
  const [match, setMatch] = useState(null);
  const decided = Boolean(chat.comparison) && !chat.comparison.pending;
  useEffect(() => {
    setMatch(null);
    if (!decided) return undefined;
    let live = true;
    bridge.arena.match({ id: chat.id }).then((read) => { if (live) setMatch(read); }, () => {});
    return () => { live = false; };
  }, [chat.id, decided]);
  return match;
}

const elapsed = (ms) => (ms > 0 && ms < 1000 ? "<1s" : formatElapsed(ms));

function Crown({ size = 14 }) {
  return html`<span class="result-crown"><${Icon} name="lucide-crown" size=${size} /></span>`;
}

function SeatMark({ entry, index, size = 18 }) {
  return html`
    <span class="seat-mark" style=${{ width: `${size}px`, height: `${size}px` }}>
      ${entry.agentType ? html`<${EngineMark} agentType=${entry.agentType} name=${entry.engine} size=${size - 2} />` : html`<span class="seat-dot" style=${{ background: CHART_COLORS[index % CHART_COLORS.length] }}></span>`}
      ${entry.working ? html`<span class="seat-working" aria-hidden="true"></span>` : null}
    </span>
  `;
}

/**
 * The agents of a comparison beside its chat: a Result row that opens the
 * comparison's report (absent while a blind vote is pending), then one row
 * per agent with its mark, name, model and thinking level, a dot while it
 * works and a crown on the agent the person picked. Cost and time live in
 * the Result, not here. `selected` is null for
 * the Result, else the shown agent's column id.
 */
export function SeatRail({ entries, selected, resultLocked, winnerSessionId, onSelect }) {
  return html`
    <aside class="seat-rail" aria-label=${t("Agents")} data-seat-rail>
      ${resultLocked ? null : html`
        <button type="button" class=${`seat-row seat-result ${selected === null ? "is-active" : ""}`} data-compare-entry aria-current=${selected === null ? "page" : undefined} aria-label=${t("Open comparison result")} onClick=${() => onSelect(null)}>
          <span class="seat-result-mark"><${Icon} name="lucide-chart-no-axes-column-increasing" size=${18} /></span>
          <span class="seat-result-label">${t("Result")}</span>
          <span class="seat-chevron"><${Icon} name="lucide-chevron-right" size=${14} /></span>
        </button>
      `}
      <div class=${`seat-list ${resultLocked ? "" : "has-result"}`}>
        ${entries.map((entry, index) => html`
          <button type="button" key=${entry.columnId} class=${`seat-row ${selected === entry.columnId ? "is-active" : ""}`} data-seat=${entry.columnId} aria-current=${selected === entry.columnId ? "page" : undefined} onClick=${() => onSelect(entry.columnId)}>
            <${SeatMark} entry=${entry} index=${index} />
            <span class="seat-text">
              <span class="seat-name">${entry.engine}${entry.sessionId === winnerSessionId ? html` <${Crown} size=${13} />` : null}</span>
              ${entry.llm ? html`<span class="seat-model">${[entry.llm, entry.effort].filter(Boolean).join(" · ")}</span>` : null}
            </span>
          </button>
        `)}
      </div>
    </aside>
  `;
}

/** The web's "You chose Codex" bar over an agent's transcript once the comparison is decided, with the reasons and "Compare cost and time" back to the Result. */
export function ChoiceBanner({ label, why, onOpenResult }) {
  if (!label) return null;
  return html`
    <div class="choice-banner" data-arena-result-banner>
      <${Crown} size=${14} />
      <span class="choice-banner-label">${label}</span>
      ${why?.length ? html`<span class="quiet" data-arena-result-why>${why.join(" · ")}</span>` : null}
      <span class="toolbar-space"></span>
      <${Button} variant="secondary" size="sm" data-arena-result-open onClick=${onOpenResult}><${Icon} name="lucide-chart-no-axes-column-increasing" size=${14} />${t("Compare cost and time")}</${Button}>
    </div>
  `;
}

function MetricBar({ fraction, color, parts = null }) {
  const charged = chargedParts(parts);
  const total = charged.reduce((sum, part) => sum + part.usd, 0);
  const filled = `${Math.max(0, Math.min(1, fraction)) * 100}%`;
  return html`
    <span class="metric-track" aria-hidden="true">
      ${charged.length && total > 0
        ? html`<span class="metric-fill is-split" style=${{ width: filled }}>${charged.map((part) => html`<span key=${part.key} style=${{ width: `${(part.usd / total) * 100}%`, background: color, opacity: part.opacity }}></span>`)}</span>`
        : html`<span class="metric-fill" style=${{ width: filled, background: color }}></span>`}
    </span>
  `;
}

function ShareResult({ chartRef, revision }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const current = useRef(revision);
  current.current = revision;
  const request = useRef(0);
  useEffect(() => { setFailed(false); return () => { request.current++; }; }, [revision]);
  const share = async (toX) => {
    const attempt = ++request.current;
    setBusy(true);
    setFailed(false);
    try {
      const chart = chartRef.current;
      const shot = chart ? await resultPicture(chart).catch(() => null) : null;
      if (request.current !== attempt || current.current !== revision) return;
      if (!shot) { setFailed(true); return; }
      const saved = await bridge.arena.saveChart({ dataUrl: shot }).catch(() => null);
      if (toX && saved?.saved) await bridge.app.openExternal({ url: X_INTENT }).catch(() => setFailed(true));
    } finally {
      setBusy(false);
    }
  };
  const open = (event) => void showMenu({ anchor: event.currentTarget.getBoundingClientRect(), align: "end", label: t("Share result"), rows: [
    { label: t("Download chart"), action: () => share(false) },
    { label: t("Share to X"), detail: t("Saves the chart to attach to your post"), action: () => share(true) },
  ] });
  return html`
    ${failed ? html`<span class="quiet" role="status">${t("The chart could not be made. Try again.")}</span>` : null}
    <${Button} variant="secondary" size="sm" data-share-result aria-haspopup="menu" disabled=${busy} onClick=${open}><${Icon} name="lucide-share-2" size=${14} />${t("Share result")}</${Button}>
  `;
}

const statusClass = (status) => (status === "Completed" ? "is-positive" : status === "Interrupted" ? "is-danger" : "is-muted");

/**
 * A comparison's Result: "Result · 3 agents · $0.03" with Share result, the
 * person's choice with what voters said, then one card that ranks the agents
 * by cost and time — each row the agent with its model, the cost with a bar
 * shaded by what it went to (named on hover), tokens, time with its bar, and
 * status, with Cheapest
 * and Fastest under the winning figures — and how the community voted on the
 * same lineup once enough have. Share result downloads that card, or downloads
 * it and opens a post on X. Choosing an
 * agent's name opens its transcript.
 */
export function ComparisonResult({ chat, entries, match, onSelect, onRetryFacts }) {
  const cardRef = useRef(null);
  const revision = JSON.stringify({ chatId: chat.id, comparison: chat.comparison, entries });
  const current = useRef(revision);
  current.current = revision;
  useEffect(() => captureRequestedResult({ request: bridge.bootstrap?.resultCapture, chat, entries, card: cardRef.current, current: () => current.current === revision }), [revision]);
  const basis = costBasis(entries);
  const scale = barScale(entries, basis);
  const vote = match?.vote ?? null;
  const winnerAt = vote?.outcome === "win" ? entries.findIndex((entry) => entry.sessionId === vote.winnerSessionId) : -1;
  const label = choiceLabel(vote, entries);
  const community = vote?.community ?? null;
  const rows = communityRows(community);
  return html`
    <div class="result-view" data-comparison-result>
      <div class="result-inner">
        <header class="result-head">
          <h1>${t("Result")}</h1>
          <span class="result-meta">${headerMeta(entries)}</span>
          <span class="toolbar-space"></span>
          <${ShareResult} chartRef=${cardRef} revision=${JSON.stringify(entries)} />
        </header>
        ${entries.some((entry) => entry.loadState === "error") ? html`<p class="system" role="status">${t("Some results could not be loaded.")} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => { onRetryFacts?.(); cardRef.current?.focus(); }}>${t("Try again")}</button></p>` : null}
        ${label ? html`
          <section class="result-choice" aria-label=${t("Your choice")}>
            ${winnerAt >= 0 ? html`<${Crown} size=${16} />` : null}<strong>${label}</strong>${vote.why?.length ? html`<span class="quiet">${vote.why.join(" · ")}</span>` : null}
            <span class="toolbar-space"></span>
            <${MatchComments} id=${chat.id} compact />
          </section>
        ` : null}
        <section class="result-card" ref=${cardRef} data-result-chart aria-label=${t("Cost and time")} tabIndex="0">
          <${Table} class="result-table">
            <thead><tr><th>${t("Agent")}</th><th class="is-number">${t("Cost")}</th><th class="is-number">${t("Tokens")}</th><th class="is-number">${t("Time")}</th><th class="result-status-head">${t("Status")}</th></tr></thead>
            <tbody>
              ${entries.map((entry, index) => {
                const color = CHART_COLORS[index % CHART_COLORS.length];
                const status = entryStatus(entry);
                const charged = chargedParts(entry.parts);
                const metered = basis === "metered" && entry.hasTurns && entry.costUsd !== null && entry.listUsd !== null ? formatUsd(Math.max(entry.costUsd, entry.listUsd ?? 0)) : costText(entry);
                return html`
                  <tr key=${entry.columnId} data-result-row=${entry.columnId} class=${winnerAt === index ? "is-chosen" : ""}>
                    <td>
                      <button type="button" class="result-agent" aria-label=${t("Open {engine} · {llm} thread", { engine: entry.engine, llm: entry.llm })} onClick=${() => onSelect(entry.columnId)}>
                        <${SeatMark} entry=${entry} index=${index} size=${28} />
                        <span class="result-agent-text">
                          <strong>${entry.engine}${winnerAt === index ? html` <${Crown} size=${14} />` : null}</strong>
                          <span>${entry.llm}</span>
                        </span>
                      </button>
                    </td>
                    <td class="is-number" title=${charged.length ? charged.map((part) => `${formatUsd(part.usd)} ${part.label}`).join(" · ") : undefined}>
                      <span class=${`result-figure ${entry.hasTurns ? "" : "is-faint"}`}>${metered}${entry.working && entry.hasTurns && entry.costUsd !== null ? html`<span class="is-faint" title=${t("Its computer may still add charges")}>+</span>` : null}</span>
                      ${entry.hasTurns && entry.costUsd !== null ? html`<${MetricBar} fraction=${scale.cost[index]} color=${color} parts=${entry.parts} />` : null}
                      ${scale.lowestCost === index ? html`<span class="result-best">${t("Cheapest")}</span>` : null}
                      ${entry.working && entry.hasTurns && entry.costUsd !== null ? html`<span class="result-note">${t("Costs are still settling")}</span>` : null}
                      ${charged.length ? html`<span class="visually-hidden">${charged.map((part) => `${formatUsd(part.usd)} ${part.label}`).join(", ")}</span>` : null}
                    </td>
                    <td class="is-number"><span class=${`result-figure ${entry.hasTurns ? "" : "is-faint"}`}>${entry.hasTurns && entry.tokens !== null ? formatTokens(entry.tokens) : "—"}</span></td>
                    <td class="is-number">
                      <span class=${`result-figure ${entry.hasTurns && entry.durationMs > 0 ? "" : "is-faint"}`}>${entry.hasTurns && entry.durationMs > 0 ? elapsed(entry.durationMs) : "—"}</span>
                      ${entry.hasTurns && entry.durationMs > 0 ? html`<${MetricBar} fraction=${scale.time[index]} color=${color} />` : null}
                      ${scale.fastest === index ? html`<span class="result-best">${t("Fastest")}</span>` : null}
                    </td>
                    <td class=${`result-status ${statusClass(status)}`}>${t(status)}</td>
                  </tr>
                `;
              })}
            </tbody>
          </${Table}>
        </section>
        ${rows.length ? html`
          <section class="result-community" aria-label=${t("Community preferences")}>
            <h3 title=${t("Human votes on this exact lineup. Not a published ranking.")}>${t("Community votes")}<span class="quiet">${t("{votes} votes", { votes: community.votes })}</span></h3>
            <ul>${rows.map((row) => html`<li key=${row.key} data-community-row=${row.key}><span>${row.label}</span><span class="community-track" aria-hidden="true"><span style=${{ width: `${Math.round(row.share * 100)}%` }}></span></span><span class="quiet" title=${t("{votes} votes", { votes: row.votes })}>${Math.round(row.share * 100)}%</span></li>`)}</ul>
          </section>
        ` : null}
      </div>
    </div>
  `;
}
