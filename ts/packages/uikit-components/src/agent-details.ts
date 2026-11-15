/**
 * An agent's details in three parts, shared by the web app and the Mac app so both read and word them the same way.
 * It has no imports, so desktop/ui/scripts/sync-web-agent-details.js strips its types into the Mac's copy.
 */

/** One of the three parts of an agent's details. */
export type AgentDetailPart = "overview" | "plugins" | "routines";

/** The three parts of an agent's details, in the order both apps show them. */
export const AGENT_DETAIL_PARTS: readonly { id: AgentDetailPart; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "routines", label: "Automations" },
  { id: "plugins", label: "Plugins" },
];

/** The words of an agent's details, in English; each app translates them with its own dictionary. */
export const AGENT_DETAILS_COPY: Readonly<Record<string, string>> = {
  job: "Job",
  noJob: "No job written down yet.",
  engine: "Engine",
  record: "Record",
  answers: "Where it answers",
  answersEmpty: "It does not answer in any chat app yet.",
  connectChat: "Connect a chat app",
  routinesEmpty: "No automations yet.",
  newRoutine: "New automation",
  run: "Run now",
  pause: "Pause",
  resume: "Resume",
  remove: "Delete",
  paused: "Paused",
  instructions: "Instructions",
  instructionsLine: "AGENTS.md, read at the start of every new chat.",
};

type Translate = (english: string, values?: Record<string, string | number>) => string;

const fill: Translate = (english, values) =>
  values ? english.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match)) : english;

/** The parts of a routine run its row reads. `status` is absent from an older platform. */
export type RoutineRunOutcome = {
  status?: "running" | "succeeded" | "failed" | "unknown";
  finished_at?: string | null;
  error: { message: string } | null;
  turn_error?: { message: string } | null;
};

/** A routine run row's line, the same on the web and the Mac: whether it finished, and how. `formatDate` writes the finish time in the viewer's words. */
/** This device's time zone for a new schedule, or UTC when the browser reports one that schedules cannot use. */
export function deviceTimeZone(read: () => string = () => Intl.DateTimeFormat().resolvedOptions().timeZone): string {
  try {
    const zone = read();
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone === "Etc/Unknown" ? "UTC" : zone;
  } catch {
    return "UTC";
  }
}

export function routineRunLine(run: RoutineRunOutcome, formatDate: (iso: string) => string, translate: Translate = (english, values) => fill(english, values)): { text: string; failed: boolean } {
  const failure = run.error ?? run.turn_error;
  if (failure) return { text: translate("Failed: {reason}", { reason: failure.message }), failed: true };
  if (run.status === "succeeded") return { text: run.finished_at ? translate("Succeeded · finished {when}", { when: formatDate(run.finished_at) }) : translate("Succeeded"), failed: false };
  if (run.status === "unknown") return { text: translate("Outcome unknown"), failed: false };
  return { text: translate(run.status === "running" ? "Running" : "Run started"), failed: false };
}

/** An automation's schedule as its form holds it: the Repeat choice and the words typed for it. */
export type RoutineScheduleFields = { frequency: string; minute: string | number; expression: string; timezone: string };

/** One schedule field that failed its check when the automation was saved, and what to fix, in English. */
export type RoutineScheduleError = { field: "minute" | "expression" | "timezone"; message: string };

/**
 * What is wrong with an automation's schedule when the person saves it, the same on the web and the Mac: a minute
 * outside 0 to 59, a cron expression that is not five plain fields, a time zone this device does not know. Empty
 * when the schedule can be saved; a manual automation has no schedule to check.
 */
export function routineScheduleErrors(form: RoutineScheduleFields): RoutineScheduleError[] {
  if (form.frequency === "manual") return [];
  const errors: RoutineScheduleError[] = [];
  const minute = String(form.minute).trim();
  if (form.frequency === "hourly" && !(/^\d{1,2}$/.test(minute) && Number(minute) <= 59)) {
    errors.push({ field: "minute", message: "Enter a minute from 0 to 59." });
  }
  const fields = form.expression.trim().split(/\s+/);
  if (form.frequency === "custom" && !(fields.length === 5 && fields.every((field) => /^[0-9*,/-]+$/.test(field)))) {
    errors.push({ field: "expression", message: "Enter a cron expression of five fields, such as 0 9 * * 1." });
  }
  const zone = form.timezone.trim();
  let known = zone !== "";
  try {
    if (known) new Intl.DateTimeFormat("en", { timeZone: zone });
  } catch {
    known = false;
  }
  if (!known) errors.push({ field: "timezone", message: "Enter a time zone, such as America/New_York." });
  return errors;
}

/** Whether two ids name the same resource, with or without its public prefix (`sess_abc` and `abc`). */
export function sameResourceId(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const bare = (id: string) => id.replace(/^[a-z]+_/, "");
  return a === b || bare(a) === bare(b);
}

/** A row of the workspace's agent record (`GET /v1/record/agents`), as much of it as the Overview reads. */
export type AgentRecordRowLike = {
  agent_id: string | null;
  sessions: number;
  decisions: { won: number; lost: number; did_the_job: { yes: number; no: number } };
};

/**
 * The Overview's record line for one agent: its chats, how often it did the job and how it fared when compared, from
 * the rows the record keeps for it. Null when the record holds no chat of this agent.
 */
export function agentRecordLine(rows: readonly AgentRecordRowLike[], agentId: string, t: Translate = fill): string | null {
  const mine = rows.filter((row) => sameResourceId(row.agent_id, agentId));
  const chats = mine.reduce((sum, row) => sum + row.sessions, 0);
  if (!chats) return null;
  const did = mine.reduce((sum, row) => sum + row.decisions.did_the_job.yes, 0);
  const asked = did + mine.reduce((sum, row) => sum + row.decisions.did_the_job.no, 0);
  const won = mine.reduce((sum, row) => sum + row.decisions.won, 0);
  const compared = won + mine.reduce((sum, row) => sum + row.decisions.lost, 0);
  return [
    chats === 1 ? t("1 chat") : t("{count} chats", { count: chats }),
    asked ? t("did the job {done} of {asked}", { done: did, asked }) : null,
    compared ? t("won {won} of {compared} comparisons", { won, compared }) : null,
  ].filter(Boolean).join(" · ");
}

/** A routine as both apps read it from `GET /v1/routines`, as much of it as this needs. */
export type AgentRoutineLike = { target: { type: string; agent?: string }; archived_at?: string | null };

/** The agent a routine runs in a chat of its own, or null for one that runs in an existing chat. */
export function routineAgent(routine: AgentRoutineLike): string | null {
  return routine.target.type === "new_session" && routine.target.agent ? routine.target.agent : null;
}

/** Whether a routine runs this agent: it starts or reuses a chat of its own with the agent, and is not deleted. */
export function runsAgent(routine: AgentRoutineLike, agentId: string): boolean {
  return !routine.archived_at && sameResourceId(routineAgent(routine) ?? undefined, agentId);
}

/** A chat-app connection as the channel service lists it (`GET /v1/channels/connections`). */
export type ChatConnectionLike = { status: string; bound_session: { id: string; label: string } | null };

/** Whether this agent answers in a chat-app connection: it is connected and answered by one of the agent's chats. */
export function answersIn(connection: ChatConnectionLike, sessionIds: readonly (string | null | undefined)[]): boolean {
  return connection.status === "CONNECTED" && sessionIds.some((id) => sameResourceId(connection.bound_session?.id, id));
}
