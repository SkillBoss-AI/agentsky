/**
 * What a person reads in place of a machine's name. The web uses this module
 * and the Mac's copy is generated from it, so a name reads the same on both.
 */

const GENERATED_TITLES = [
  /^Playground \d+$/,
  /^[a-z]+(?:_[a-z]+)* · [\w./:-]+$/,
  /^acp-[a-z0-9-]*[0-9a-f]{6,}$/,
  /^c[a-z0-9]{24}$/,
  /^(?:sess|thr|run|chat|agt)_[A-Za-z0-9]{8,}$/,
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  /^[0-9a-f]{16,}$/,
];

/** A title the system made up rather than a person or the titling model: never shown. */
export function isGeneratedTitle(title: string | null | undefined): boolean {
  const text = (title ?? "").trim();
  return GENERATED_TITLES.some((pattern) => pattern.test(text));
}

const RUN_STAMP = /\s+[—–-]\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?)$/;

/** The name a run's stamped title carries ("Radar" in "Radar — 2026-10-30T21:00"), null without a stamp. */
export function stampedName(title: string | null | undefined): string | null {
  return title && RUN_STAMP.test(title) ? title.replace(RUN_STAMP, "") : null;
}

/** When a run ran, for its row under a folded automation: its title's stamp, else when it last changed. Null when neither says. */
export function runDate(run: { title?: string | null; updatedAt?: string | number | Date | null }, locale?: string): string | null {
  const stamp = run.title ? RUN_STAMP.exec(run.title)?.[1] : undefined;
  const at = new Date(stamp ? (stamp.endsWith("Z") ? stamp : `${stamp}Z`) : run.updatedAt ?? Number.NaN);
  return Number.isNaN(at.getTime()) ? null : at.toLocaleString(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Repeated runs of one automation folded into one entry. */
export type FoldedRuns<T> = { runsKey: string; runs: T[]; title: string | null | undefined; updatedAt: unknown };

/**
 * Rows in their order with the repeated runs of one automation folded where the newest stands, newest run first. A run
 * belongs to the automation its `routineId` names; a run whose id the rail could not read joins by its stamped name.
 */
export function foldRuns<T extends { title?: string | null; routineId?: string | null; updatedAt?: unknown }>(rows: readonly T[]): Array<T | FoldedRuns<T>> {
  const named = new Map<string, string>();
  for (const row of rows) {
    const name = stampedName(row.title);
    if (name && row.routineId) named.set(name, row.routineId);
  }
  const keyOf = (row: T) => {
    const name = stampedName(row.title);
    const routine = row.routineId ?? (name ? named.get(name) : null);
    return routine ? `routine:${routine}` : name ? `name:${name}` : null;
  };
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key) groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const placed = new Set<string>();
  return rows.flatMap((row): Array<T | FoldedRuns<T>> => {
    const key = keyOf(row);
    const runs = key ? groups.get(key)! : [];
    if (!key || runs.length < 2) return [row];
    if (placed.has(key)) return [];
    placed.add(key);
    return [{ runsKey: key, runs, title: row.title, updatedAt: row.updatedAt }];
  });
}

/** Which mark a folded row shows for its runs' states: the one that asks most of the person. */
export function strongestState<S extends string>(states: ReadonlyArray<S | null | undefined>): "needs_you" | "working" | "done" | null {
  return (["needs_you", "working", "done"] as const).find((state) => (states as ReadonlyArray<string | null | undefined>).includes(state)) ?? null;
}

/** Words a slug can only spell in lower case, as they are really written. */
const PROPER_WORDS: Record<string, string> = {
  agentsky: "AgentSky", aeo: "AEO", seo: "SEO", x: "X", ai: "AI", api: "API", crm: "CRM", ui: "UI", ux: "UX", pdf: "PDF", pr: "PR", qa: "QA", mcp: "MCP", ios: "iOS", xhs: "XHS",
  github: "GitHub", wechat: "WeChat", tycoon: "Tycoon", tyny: "Tyny", xiaoyin: "Xiaoyin", unity: "Unity", codex: "Codex", hypit: "Hypit", skillboss: "SkillBoss", twitter: "Twitter",
};

/** A slug as words: "seo-comparison-template" reads "SEO comparison template". Anything else is kept. */
export function readableSlug(name: string): string {
  if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(name)) return name;
  const words = name.split(/[-_]+/).map((word) => PROPER_WORDS[word] ?? word).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A computer's network name as people say it: "Ana-MacBook-Pro.local" reads "Ana MacBook Pro". */
export function readableMachineName(name: string): string {
  const bare = name.replace(/\.local$/i, "");
  return /\s/.test(bare) ? bare : bare.replace(/[-_]+/g, " ");
}

const MEETING_FILE = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-\d{3})?Z-(.+)\.(md|json)$/i;

/** A meeting note's file as a person reads it: "2026-11-04T08-05-39Z-lark.md" reads "Lark · Nov 4, 8:05 AM" when the note's own title is not at hand. Anything else is kept. */
export function meetingNoteName(name: string, locale?: string): string {
  const found = MEETING_FILE.exec(name);
  if (!found) return name;
  const [, day, hours, minutes, seconds, app] = found;
  const when = new Date(`${day}T${hours}:${minutes}:${seconds}Z`).toLocaleString(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const word = PROPER_WORDS[app.toLowerCase()] ?? readableSlug(app);
  return `${word.charAt(0).toUpperCase()}${word.slice(1)} · ${when}`;
}

/** A file only the system reads: a database, one named by its hash, a session archive, a meeting note's facts sidecar, or an upload with an expiry, which is how the app sends a folder to a session. Hidden from file lists. */
export function isSystemFile(name: string, expiresAt?: string | null): boolean {
  if (expiresAt) return true;
  return MEETING_FILE.exec(name)?.[6].toLowerCase() === "json" || /\.(?:sqlite3?|db)(?:-wal|-shm|-journal)?$/i.test(name) || /^[0-9a-f]{32,}(?:\.\w+)?$/i.test(name) || /^[a-z]+(?:_[a-z]+)*-session\.zip$/.test(name);
}

/**
 * The chat a secrets group was made for, or null for a group a person named.
 * A chat makes its own group; those are plumbing, not a library to browse.
 */
export function chatOfSecretsGroup(name: string): string | null {
  const made = /^(.*?) · [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.exec(name);
  if (made) return made[1].replace(/^Chat: /, "");
  return name.startsWith("Session from import") ? "Imported chat" : null;
}

const SECRET_ACRONYMS = new Set(["API", "URL", "ID", "MCP", "SSH", "AWS", "GCP", "CLI"]);

/** A secret's environment name as words: "DEEPSEEK_API_KEY" reads "Deepseek API key". Anything else is kept. */
export function readableSecretName(name: string): string {
  if (!/^[A-Z0-9]+(?:_[A-Z0-9]+)+$/.test(name)) return name;
  const words = name.split("_").map((word) => (SECRET_ACRONYMS.has(word) ? word : word.toLowerCase()));
  return words.join(" ").replace(/^./, (first) => first.toUpperCase());
}

/** A secret only the system uses, such as a stand-in for a git credential: hidden from lists. */
export function isSystemSecret(name: string): boolean {
  return /_PLACEHOLDER$/.test(name);
}
