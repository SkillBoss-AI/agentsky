import { readFileSync } from "node:fs";
import type { Command } from "commander";
import { api } from "./api.js";

const MEDIA_KINDS = ["images", "videos", "speech", "transcriptions"] as const;
type Money = { amount: number; currency: string } | null;
type WebResult = { rank: number; title: string | null; url: string; snippet: string | null };
type WebSearch = { id: string; status: string; endpoint: string; request_id: string; answer: string | null; results: WebResult[]; filtered: number; truncated: boolean; cost: Money };
type MediaJob = { id: string; kind: string; endpoint: string; status: string; request_id: string; cost: Money; files: { id: string; filename: string }[]; delivery: string; output?: unknown; error: { code: string; message: string } | null };

/** Reads a JSON object from `--input` or `--input-file` (`-` is stdin). */
export function readInput(opts: { input?: string; inputFile?: string }): Record<string, unknown> | undefined {
  if (opts.input !== undefined && opts.inputFile !== undefined) throw new Error("pass --input or --input-file, not both");
  const text = opts.inputFile !== undefined ? readFileSync(opts.inputFile === "-" ? 0 : opts.inputFile, "utf8") : opts.input;
  if (text === undefined) return undefined;
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("the input is a JSON object");
  return value as Record<string, unknown>;
}

const cost = (money: Money) => (money ? `, $${money.amount}` : "");

/** The results one per line: rank, title and address, then the snippet. */
export function renderSearch(search: WebSearch): string {
  if (search.status === "running") return `${search.id} running\nstill running: run the same search again with --request-id ${search.request_id}`;
  const lines = [`${search.endpoint}${cost(search.cost)}${search.filtered ? `, ${search.filtered} non-public results dropped` : ""}`];
  if (search.answer) lines.push(search.answer, "");
  for (const result of search.results) lines.push(`${result.rank}. ${result.title ?? result.url}\n   ${result.url}${result.snippet ? `\n   ${result.snippet}` : ""}`);
  if (search.truncated) lines.push("(more results: raise --limit)");
  return lines.join("\n");
}

/** One line for a job: its id, status and cost, then its saved files or what to run next. */
export function renderJob(job: MediaJob): string {
  const head = `${job.id} ${job.status}${cost(job.cost)}`;
  if (job.status === "running") return `${head}\nstill running: sky media show ${job.id}`;
  if (job.error) return `${head}\n${job.error.code}: ${job.error.message}`;
  if (job.status === "completed" && job.delivery === "pending") return `${head}\nnot saved yet: sky media save ${job.id}`;
  if (job.status === "canceled" && job.delivery === "withdrawing") return `${head}\nits media are still in Files: sky media cancel ${job.id} again`;
  const files = job.files.map((file) => `saved to Files: ${file.filename} (${file.id})`);
  return [head, ...files, ...(job.output ? [JSON.stringify(job.output, null, 2)] : [])].join("\n");
}

/** Web search and media jobs, each charged by the gateway to the caller's key. */
export function registerSearchMediaCommands(program: Command): void {
  const search = program.command("search").description("search the web through the API gateway, charged to your balance");
  search.command("web [query...]").description("search the web or read pages through a web-search endpoint (default exa/search); every endpoint answers the same results. This spends money at the endpoint's gateway price")
    .option("--endpoint <id>", "a web-search provider/endpoint id, such as deepseek/search or exa/contents")
    .option("--input <json>", "the endpoint's own input object instead of a query")
    .option("--input-file <path>", "read the input object from a file (- for stdin)")
    .option("--limit <n>", "at most this many results (1 to 50, default 10)")
    .option("--request-id <id>", "reuse on retry so the run is not started, or charged, twice")
    .option("--json", "print as JSON")
    .action(async (words: string[], opts: { endpoint?: string; input?: string; inputFile?: string; limit?: string; requestId?: string; json?: boolean }) => {
      const input = readInput(opts);
      const query = words.join(" ").trim();
      if (!input && !query) throw new Error("give a query, or --input");
      const body = { ...(opts.endpoint ? { endpoint: opts.endpoint } : {}), ...(input ? { input } : { query }), ...(opts.limit ? { limit: Number(opts.limit) } : {}) };
      const result = await api<WebSearch>("POST", "/search/web", body, opts.requestId ? { idempotencyKey: opts.requestId } : {});
      console.log(opts.json ? JSON.stringify(result, null, 2) : renderSearch(result));
    });

  const media = program.command("media").description("make images, video or speech, or transcribe audio, with a gateway model, charged to your balance");
  const print = (job: MediaJob, json?: boolean) => console.log(json ? JSON.stringify(job, null, 2) : renderJob(job));
  media.command("create <kind> <endpoint>").description(`start a media job (kind: ${MEDIA_KINDS.join(", ")}); its media are saved to your Files when it completes. This spends money at the model's gateway price`)
    .option("--input <json>", "the model's input object")
    .option("--input-file <path>", "read the input object from a file (- for stdin)")
    .option("--request-id <id>", "reuse on retry with the same request: the same id answers the same job, and another request under it is refused")
    .option("--json", "print as JSON")
    .action(async (kind: string, endpoint: string, opts: { input?: string; inputFile?: string; requestId?: string; json?: boolean }) => {
      if (!(MEDIA_KINDS as readonly string[]).includes(kind)) throw new Error(`kind is one of ${MEDIA_KINDS.join(", ")}`);
      const input = readInput(opts);
      if (!input) throw new Error("give --input or --input-file");
      print(await api<MediaJob>("POST", `/media/${kind}`, { endpoint, input }, opts.requestId ? { idempotencyKey: opts.requestId } : {}), opts.json);
    });
  media.command("show <job_id>").description("where a media job stands and its saved files; reading never saves and costs nothing")
    .option("--json", "print as JSON")
    .action(async (jobId: string, opts: { json?: boolean }) => print(await api<MediaJob>("GET", `/media/jobs/${encodeURIComponent(jobId)}`), opts.json));
  media.command("save <job_id>").description("save a completed media job's media to your Files with your own write key; saving again answers the same files")
    .option("--json", "print as JSON")
    .action(async (jobId: string, opts: { json?: boolean }) => print(await api<MediaJob>("POST", `/media/jobs/${encodeURIComponent(jobId)}/deliver`), opts.json));
  media.command("cancel <job_id>").description("withdraw a media job whose media are not saved yet, so they never are; a supplier task already accepted may still be charged")
    .option("--json", "print as JSON")
    .action(async (jobId: string, opts: { json?: boolean }) => print(await api<MediaJob>("POST", `/media/jobs/${encodeURIComponent(jobId)}/cancel`), opts.json));
}
