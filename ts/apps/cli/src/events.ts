// `sky events` — the work graph log: everything that happened in a task, a
// session or your own work, and the full body of any intermediate result.

export type WorkEvent = {
  id: string;
  log: "person" | "workspace";
  kind: string;
  occurred_at: string;
  surface: string;
  actor: { kind: string; session_id?: string; user_id?: string };
  objects: { type: string; id: string; role?: string }[];
  session_id: string | null;
  task_id: string | null;
};

export type EventPage = { data: WorkEvent[]; next_cursor: string | null };

export type EventFilters = { task?: string; session?: string; object?: string; kind?: string; from?: string; to?: string; cursor?: string; limit?: string };

/** The query string for GET /v1/events. */
export function eventsQuery(opts: EventFilters): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(opts)) if (value) params.set(name, value);
  const query = params.toString();
  return query ? `?${query}` : "";
}

/** One event per line: time, kind, who, through what, and the objects it touched. */
export function renderEventPage(page: EventPage): string {
  const lines = page.data.map((event) => {
    const who = event.actor.session_id ? `agent ${event.actor.session_id}` : event.actor.kind;
    const objects = event.objects.map((object) => `${object.type}:${object.id.length > 24 ? `${object.id.slice(0, 12)}…` : object.id}${object.role ? `(${object.role})` : ""}`).join(" ");
    return `${event.occurred_at}  ${event.id}  ${event.kind.padEnd(26)} ${who} via ${event.surface}  ${objects}`;
  });
  if (!page.data.length) lines.push("no events on this page");
  if (page.next_cursor) lines.push(`more: --cursor ${page.next_cursor}`);
  return lines.join("\n");
}

export type DigestFilters = { period?: string; from?: string; to?: string; limit?: string };

export type Digest = {
  id: string;
  period: "day" | "hour";
  window?: { key: string; from: string; to: string; time_zone: string };
  title?: string;
  summary?: string | null;
  activities?: { title: string; where: string; what: string; decisions: string[]; outputs: string[]; event_ids: string[] }[];
  stats?: { events: number };
};

export type DigestPage = { data: Digest[] };

/** Each digest as a heading, its summary, and its activities with the events they cite. */
export function renderDigestPage(page: DigestPage): string {
  if (!page.data.length) return "no digests in this range";
  return page.data.map((digest) => {
    const lines = [`${digest.window?.key ?? digest.id}  ${digest.title ?? ""}  (${digest.stats?.events ?? 0} events, ${digest.id})`];
    if (digest.summary) lines.push(digest.summary);
    for (const activity of digest.activities ?? []) {
      lines.push(`- ${activity.title}${activity.where ? ` [${activity.where}]` : ""}: ${activity.what}`);
      for (const decision of activity.decisions) lines.push(`    decision: ${decision}`);
      for (const output of activity.outputs) lines.push(`    output: ${output}`);
      lines.push(`    events: ${activity.event_ids.join(" ")}`);
    }
    return lines.join("\n");
  }).join("\n\n");
}

export type TimelinePause = { since: string; until: string | null };

export type TimelineDay = {
  date: string;
  time_zone: string;
  paused: TimelinePause | null;
  pauses: { start_at: string; end_at: string | null }[];
  stretches: { kind: "work" | "away"; start_at: string; end_at: string; title: string; minutes: number; counts: { actions: number; screens: number; file_saves: number; commits: number } }[];
  summaries: { day: Digest | null; hours: Digest[] };
};

/** Whether the timeline is paused, in a line. */
export function renderTimelinePause(paused: TimelinePause | null): string {
  if (!paused) return "recording";
  return `paused since ${paused.since}${paused.until ? `, until ${paused.until}` : ", until you resume"}`;
}

function clockTime(at: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }).format(new Date(at));
}

/** A day as one line per stretch and pause, in time order, under its digest's summary. */
export function renderTimelineDay(day: TimelineDay): string {
  const span = (from: string, to: string | null) => `${clockTime(from, day.time_zone)}–${to ? clockTime(to, day.time_zone) : "now"}`;
  const rows = [
    ...day.stretches.map((stretch) => ({
      at: stretch.start_at,
      line: `${span(stretch.start_at, stretch.end_at)}  ${stretch.title}${stretch.kind === "work" ? `  (${stretch.minutes} min, ${stretch.counts.actions} action${stretch.counts.actions === 1 ? "" : "s"})` : ""}`,
    })),
    ...day.pauses.map((pause) => ({ at: pause.start_at, line: `${span(pause.start_at, pause.end_at)}  Paused` })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const summary = day.summaries.day?.summary;
  return [
    `${day.date} (${day.time_zone})  ${renderTimelinePause(day.paused)}`,
    ...(summary ? [summary] : []),
    ...(rows.length ? rows.map((row) => row.line) : ["nothing recorded this day"]),
  ].join("\n");
}

/** What Sky's background work cost the workspace, as `GET /v1/sky` answers it. */
export type BackgroundSpend = { today_cents: number; month_cents: number; daily_cap_cents: number; capped: boolean };

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** Background spend in a line: today against the day cap, and this month. */
export function renderBackgroundSpend(spend: BackgroundSpend): string {
  return `Background work: ${dollars(spend.today_cents)} of ${dollars(spend.daily_cap_cents)} today${spend.capped ? " (capped until tomorrow)" : ""}, ${dollars(spend.month_cents)} this month`;
}

/** A whole number of cents, or null for the word that means "no value of its own". */
export function parseCents(value: string, none: string): number | null {
  if (value.trim().toLowerCase() === none) return null;
  if (!/^\d+$/.test(value.trim())) throw new Error(`give a whole number of cents, or "${none}"`);
  return Number(value.trim());
}

/** The workspace's digest settings, as `/v1/digests/settings` answers them. */
export type DigestSettings = { workspace: string; enabled: boolean; daily_cap_cents: number | null; workspace_daily_cap_cents: number; today_cents: number; capped: boolean };

/** The workspace's digest settings in two lines. */
export function renderDigestSettings(settings: DigestSettings): string {
  return [
    `Digests in ${settings.workspace} are ${settings.enabled ? "on" : "off"}${settings.capped ? ", capped until tomorrow" : ""}.`,
    `Today ${dollars(settings.today_cents)}; digest cap ${settings.daily_cap_cents === null ? "none" : dollars(settings.daily_cap_cents)}; background cap ${dollars(settings.workspace_daily_cap_cents)}.`,
  ].join("\n");
}

/** Whether the caller's own digests run in a workspace, as `/v1/digests/me` answers it. */
export type MyDigests = { workspace: string; scope: "personal" | "workspace"; enabled: boolean; workspace_enabled: boolean };

/** The caller's own digest switch in a line. */
export function renderMyDigests(digests: MyDigests): string {
  const what = digests.scope === "personal" ? "Your personal digest" : `Your digests in ${digests.workspace}`;
  return `${what}: ${digests.enabled ? "on" : "off"}${digests.workspace_enabled ? "" : " (the workspace has digests off)"}.`;
}
