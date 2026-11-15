import { formatUsd } from "./cost-readout.mjs";
import { t } from "./i18n.mjs";

/** Whether this conversation's comparison still withholds its engine identity. */
export function isBlindChat(chat) {
  if (chat?.comparison?.pending === false) return false;
  return chat?.blind === true || (chat?.comparison?.pending === true && (chat.comparison.hidden === true || chat.columns?.some((column) => column.blind === true)));
}

/** Per-agent hues of the web's comparison chart and table, index-stable. */
export const CHART_COLORS = ["#5EA8F6", "#53C08B", "#B78AF7", "#F0A45C", "#5FC9E0", "#E8C25A", "#E0736A", "#93A0B4"];

const COST_PARTS = [
  { key: "tokens", label: "tokens", opacity: 1 },
  { key: "tools", label: "tools", opacity: 0.68 },
  { key: "cpu", label: "CPU", opacity: 0.42 },
  { key: "connectors", label: "connectors", opacity: 0.24 },
];

const titleCase = (word) => (word ? word[0].toUpperCase() + word.slice(1) : "");

/**
 * What the seat rail and the Result say about each agent of a comparison,
 * from its column, the composer's agent list (for the harness, model and
 * thinking-level names the web prints) and its session's facts: ledger totals
 * as `transcript:session-cost` reads them, receipts as
 * `transcript:turn-receipts` reads them, how long it ran (the running
 * stretches of its history, as the web times it) and whether its last turn
 * ended in an error. A run is Completed once every turn has its receipt and
 * none was interrupted. A seat whose identity the comparison still hides is
 * only its letter.
 */
export function resultEntries(columns, facts = {}, options = [], statuses = {}) {
  return columns.map((column) => {
    const agent = column.blind ? null : options.find((entry) => entry.agentType === column.agentType) ?? null;
    const model = agent?.models?.find((entry) => entry.id === column.llm) ?? null;
    const effort = (model?.reasoningEfforts ?? []).find((entry) => (entry?.id ?? entry?.value ?? entry) === column.reasoningEffort);
    const seen = facts[column.sessionId] ?? {};
    const totals = seen.totals ?? null;
    const receipts = seen.receipts ?? null;
    const activeMs = seen.activeMs ?? null;
    const status = statuses[column.sessionId] ?? column.status ?? null;
    const working = status === "running" || status === "provisioning";
    const turns = totals?.turns ?? null;
    const interrupted = receipts?.some((receipt) => receipt.interrupted === true) || (!working && seen.endedInError === true) ? true
      : !working && turns > 0 && receipts?.length >= turns && seen.endedInError === false ? false : null;
    return {
      columnId: column.id,
      sessionId: column.sessionId,
      agentType: column.blind ? null : column.agentType,
      engine: column.blind ? column.name : agent?.name ?? column.name,
      llm: column.blind ? "" : model?.name ?? column.llm,
      effort: column.blind || !column.reasoningEffort ? "" : effort?.label ?? effort?.name ?? titleCase(column.reasoningEffort),
      blind: column.blind === true,
      working,
      loadState: seen.loadState ?? (totals ? "ready" : "loading"),
      hasTurns: turns > 0 || activeMs !== null || seen.ran === true ? true : seen.ran === false ? false : null,
      costUsd: Number.isFinite(totals?.billedUsd) && totals.billedUsd >= 0 ? totals.billedUsd : null,
      listUsd: Number.isFinite(totals?.listUsd) && totals.listUsd >= 0 ? totals.listUsd : null,
      coveredBy: totals?.coveredBy ?? null,
      parts: totals ? { tokens: totals.modelUsd, tools: totals.toolsUsd, cpu: totals.runtimeUsd, connectors: totals.connectorsUsd } : null,
      tokens: totals ? totals.tokens.input + totals.tokens.output : null,
      output: totals ? totals.tokens.output : null,
      durationMs: activeMs ?? totals?.durationMs ?? null,
      interrupted,
    };
  });
}

/** Whether a session's last turn ended in an error rather than an answer: its last error, answer or start is an error the platform no longer retries. */
export function endedInError(events = []) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.type === "agent.message" || event.type === "session.status_running") return false;
    if (event.type === "session.error" && event.error?.retry_status !== "retrying") return true;
  }
  return false;
}

/** A run's state in the Result's Status column, in the web's words. */
export function entryStatus(entry) {
  if (entry.hasTurns === null) return entry.loadState === "loading" ? "Loading…" : "Unavailable";
  if (!entry.hasTurns) return "Not run";
  if (entry.interrupted === true) return "Interrupted";
  if (entry.interrupted === false) return "Completed";
  return "Ran";
}

/** Whether a run may be named the cheapest or the fastest: it completed and produced output. */
export function mayBeCrowned(entry) {
  return entryStatus(entry) === "Completed" && entry.output > 0;
}

/** "billed", or "metered" when any run's list price exceeds what was charged. */
export function costBasis(entries) {
  return entries.some((entry) => entry.costUsd !== null && entry.listUsd > entry.costUsd) ? "metered" : "billed";
}

const comparedCost = (entry, basis) => (basis === "metered" ? Math.max(entry.costUsd, entry.listUsd) : entry.costUsd);

/**
 * Each run's bar length on the cost and time scales (a fraction of the
 * largest, never under a sliver), and which run is cheapest and which fastest:
 * nobody is crowned with fewer than two runs, the cheapest is not named while
 * any run still meters or when the low is shared, and only a run that
 * completed with output can be either.
 */
export function barScale(entries, basis = costBasis(entries)) {
  const ran = entries.filter((entry) => entry.hasTurns);
  const maxCost = Math.max(...ran.filter((entry) => entry.costUsd !== null && entry.listUsd !== null).map((entry) => comparedCost(entry, basis)), 0);
  const maxTime = Math.max(...ran.map((entry) => entry.durationMs), 0);
  const floor = 0.04;
  const cost = entries.map((entry) => (entry.hasTurns && entry.costUsd !== null && entry.listUsd !== null ? (maxCost > 0 ? Math.max(comparedCost(entry, basis) / maxCost, floor) : floor) : 0));
  const time = entries.map((entry) => (entry.hasTurns ? (maxTime > 0 ? Math.max(entry.durationMs / maxTime, floor) : floor) : 0));
  let lowestCost = null;
  let fastest = null;
  if (ran.length >= 2) {
    const costUnknown = entries.some((entry) => entry.working || entry.costUsd === null || entry.listUsd === null || entry.hasTurns === null);
    const timeUnknown = entries.some((entry) => entry.hasTurns === null || entry.hasTurns && entry.durationMs === null);
    entries.forEach((entry, index) => {
      if (!entry.hasTurns || entry.interrupted === true) return;
      if (!costUnknown && (lowestCost === null || comparedCost(entry, basis) < comparedCost(entries[lowestCost], basis))) lowestCost = index;
      if (!timeUnknown && entry.durationMs > 0 && (fastest === null || entry.durationMs < entries[fastest].durationMs)) fastest = index;
    });
    if (lowestCost !== null) {
      const low = comparedCost(entries[lowestCost], basis);
      if (entries.some((entry, index) => index !== lowestCost && entry.hasTurns && entry.interrupted !== true && comparedCost(entry, basis) === low)) lowestCost = null;
    }
  }
  return {
    cost,
    time,
    lowestCost: lowestCost !== null && mayBeCrowned(entries[lowestCost]) ? lowestCost : null,
    fastest: fastest !== null && mayBeCrowned(entries[fastest]) ? fastest : null,
  };
}

/** The muted figure beside the Result heading: "3 agents · $0.03", with what was charged and what was metered when they differ. */
export function headerMeta(entries) {
  const agents = `${entries.length} agent${entries.length === 1 ? "" : "s"}`;
  if (entries.some((entry) => entry.costUsd === null)) return `${agents} · ${t("Cost unavailable")}`;
  const ran = entries.filter((entry) => entry.hasTurns);
  if (!ran.length) return agents;
  const charged = ran.reduce((sum, entry) => sum + entry.costUsd, 0);
  if (ran.some(entry => entry.listUsd === null)) return `${agents} · ${formatUsd(charged)} charged · ${t("Model pricing unavailable")}`;
  const metered = ran.reduce((sum, entry) => sum + Math.max(entry.costUsd, entry.listUsd), 0);
  const soFar = ran.some((entry) => entry.working) ? " so far" : "";
  return costBasis(entries) === "metered" ? `${agents} · ${formatUsd(charged)} charged · ${formatUsd(metered)} at list price${soFar}` : `${agents} · ${formatUsd(charged)}${soFar}`;
}

/** A run's cost as the Result's Cost column prints it. */
export function costText(entry) {
  if (!entry.hasTurns || entry.costUsd === null) return "—";
  if (entry.listUsd === null) return `${formatUsd(entry.costUsd)} billed so far · ${t("Model pricing unavailable")}`;
  if (entry.costUsd === 0 && entry.listUsd > 0) return entry.coveredBy === "subscription" ? formatUsd(0) : entry.coveredBy === "arena" ? `Free · ${formatUsd(entry.listUsd)}` : `${formatUsd(0)} billed so far`;
  return formatUsd(entry.costUsd);
}

/** The kinds a run was charged in, each with its amount and its shade of the run's hue; empty unless at least two kinds were billed. */
export function chargedParts(parts) {
  if (!parts) return [];
  const charged = COST_PARTS.map((part) => ({ ...part, usd: parts[part.key] ?? 0 })).filter((part) => part.usd > 0);
  return charged.length > 1 ? charged : [];
}

/** What the person's verdict says above the Result and on a seat: "You chose Codex", "You chose equally good", "You chose none of these". */
export function choiceLabel(vote, entries) {
  if (!vote) return null;
  if (vote.outcome === "tie") return "You chose equally good";
  if (vote.outcome === "both_bad") return "You chose none of these";
  const winner = entries.find((entry) => entry.sessionId === vote.winnerSessionId);
  return winner ? `You chose ${winner.engine}` : null;
}

/** The community split as the web's Community votes draws it: one row per agent, then ties and "none of these". */
export function communityRows(community) {
  if (!community?.enough) return [];
  return [
    ...community.rows.map((row) => ({ key: `${row.agentType}|${row.llm}`, label: row.label, votes: row.votes, share: row.share })),
    ...(community.ties > 0 ? [{ key: "tie", label: t("Equally good"), votes: community.ties, share: community.ties / community.votes }] : []),
    ...(community.bothBad > 0 ? [{ key: "both_bad", label: t("None of these"), votes: community.bothBad, share: community.bothBad / community.votes }] : []),
  ];
}

/** Which agent a comparison opens on: its Result once every agent has finished a turn and no vote waits, else the agent the chat shows. */
export function initialSeat(columns, comparison, statuses = {}) {
  if (comparison?.pending) return undefined;
  const settled = columns.every((column) => {
    const status = statuses[column.sessionId] ?? column.status;
    return status !== "running" && status !== "provisioning";
  });
  return settled ? null : undefined;
}

/** The X compose page the web's Share to X opens. */
export const X_INTENT = "https://x.com/intent/tweet?text=Comparing%20agents%20on%20AgentSky&url=https%3A%2F%2Fagentsky.dev";
