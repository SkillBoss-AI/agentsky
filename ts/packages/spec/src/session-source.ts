/** Token totals a source session reports, by kind. Absent kinds were not reported. */
export type SessionSourceUsage = Partial<Record<"input_tokens" | "output_tokens" | "cache_read_tokens" | "cache_write_tokens" | "reasoning_tokens", number>>;

/** What a native session transcript says about where and how it ran. Every field is read off the records; none is guessed. */
export type SessionSourceMeta = {
  harness_version?: string;
  /** The front end that ran the harness: a Claude Code `entrypoint` (`cli`, `claude-desktop`, `sdk-cli`) or a Codex `originator`. */
  client?: string;
  model_provider?: string;
  /** Every model that answered, most-used first. */
  models?: string[];
  effort?: string;
  usage?: SessionSourceUsage;
  started_at?: string;
  ended_at?: string;
  cwd?: string;
  git?: { branch?: string; commit?: string; remote?: string };
  /** The session's own name: the last title Claude Code recorded (`custom-title`, else its latest `summary`). */
  title?: string;
};

const str = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const obj = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null);
const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/** A repository URL without the credentials a clone URL can carry. */
export function publicRemote(url: string): string {
  return url.replace(/^[^@/]+@(?=[^/]+:)/, "").replace(/\/\/[^@/]+@/, "//");
}

/**
 * Reads Claude Code and Codex transcript records one at a time and accumulates the session's
 * source metadata. Subagent records count toward models and usage but not toward the session's
 * own time range or workspace.
 */
export class SessionSourceCollector {
  private readonly modelCounts = new Map<string, number>();
  private readonly efforts = new Set<string>();
  private readonly seenMessages = new Set<string>();
  private readonly summed = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, reasoning_tokens: 0 };
  private cumulative: SessionSourceUsage | null = null;
  private readonly meta: SessionSourceMeta = {};
  private summaryTitle = "";

  push(raw: unknown): void {
    const record = obj(raw);
    if (!record) return;
    const type = str(record.type);
    if (type === "session_meta") return this.codexMeta(obj(record.payload) ?? {}, str(record.timestamp));
    if (type === "turn_context") {
      const payload = obj(record.payload) ?? {};
      this.model(str(payload.model));
      this.effort(str(payload.effort) || str(payload.reasoning_effort));
      return;
    }
    if (type === "event_msg") {
      const payload = obj(record.payload) ?? {};
      if (payload.type !== "token_count") return;
      const info = obj(payload.info);
      const total = obj(info?.total_token_usage);
      if (total) this.cumulative = { input_tokens: num(total.input_tokens), output_tokens: num(total.output_tokens), cache_read_tokens: num(total.cached_input_tokens), reasoning_tokens: num(total.reasoning_output_tokens) };
      this.model(str(info?.model) || str(payload.model));
      return;
    }
    if (type === "custom-title") {
      const title = str(record.customTitle).slice(0, 120);
      if (title) this.meta.title = title;
      return;
    }
    if (type === "summary") {
      this.summaryTitle = str(record.summary).slice(0, 120) || this.summaryTitle;
      return;
    }
    if (type === "response_item") return this.time(str(record.timestamp));
    if (type === "user" || type === "assistant") return this.claudeLine(record, type);
  }

  result(): SessionSourceMeta {
    const models = [...this.modelCounts.entries()].sort((a, b) => b[1] - a[1]).map(([model]) => model);
    const usage = Object.fromEntries(Object.entries(this.cumulative ?? this.summed).filter(([, value]) => num(value) > 0)) as SessionSourceUsage;
    return {
      ...this.meta,
      ...(!this.meta.title && this.summaryTitle ? { title: this.summaryTitle } : {}),
      ...(models.length ? { models } : {}),
      ...(this.efforts.size ? { effort: [...this.efforts].join(", ") } : {}),
      ...(Object.keys(usage).length ? { usage } : {}),
    };
  }

  private codexMeta(payload: Record<string, unknown>, timestamp: string): void {
    this.meta.harness_version ||= str(payload.cli_version) || undefined;
    this.meta.client ||= str(payload.originator) || undefined;
    this.meta.model_provider ||= str(payload.model_provider) || undefined;
    this.meta.cwd ||= str(payload.cwd) || undefined;
    const git = obj(payload.git);
    if (git && !this.meta.git) {
      const branch = str(git.branch), commit = str(git.commit_hash), remote = publicRemote(str(git.repository_url));
      if (branch || commit || remote) this.meta.git = { ...(branch ? { branch } : {}), ...(commit ? { commit } : {}), ...(remote ? { remote } : {}) };
    }
    this.time(str(payload.timestamp) || timestamp);
  }

  private claudeLine(record: Record<string, unknown>, type: string): void {
    const message = obj(record.message);
    if (type === "assistant" && message) {
      this.model(str(message.model));
      const usage = obj(message.usage), id = str(message.id);
      if (usage && (!id || !this.seenMessages.has(id))) {
        if (id) this.seenMessages.add(id);
        this.summed.input_tokens += num(usage.input_tokens);
        this.summed.output_tokens += num(usage.output_tokens);
        this.summed.cache_read_tokens += num(usage.cache_read_input_tokens);
        this.summed.cache_write_tokens += num(usage.cache_creation_input_tokens);
      }
    }
    if (record.isSidechain === true) return;
    if (str(record.version)) this.meta.harness_version = str(record.version);
    this.meta.client ||= str(record.entrypoint) || undefined;
    this.effort(str(record.effort));
    this.meta.cwd ||= str(record.cwd) || undefined;
    const branch = str(record.gitBranch);
    if (branch && branch !== "HEAD" && !this.meta.git?.branch) this.meta.git = { ...this.meta.git, branch };
    this.time(str(record.timestamp));
  }

  private model(model: string): void {
    if (model && !/^<.*>$/.test(model)) this.modelCounts.set(model, (this.modelCounts.get(model) ?? 0) + 1);
  }

  private effort(effort: string): void {
    if (effort) this.efforts.add(effort);
  }

  private time(timestamp: string): void {
    if (!timestamp || Number.isNaN(Date.parse(timestamp))) return;
    this.meta.started_at ||= timestamp;
    this.meta.ended_at = timestamp;
  }
}
