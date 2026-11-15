import { readFileSync } from "node:fs";
import type { Command } from "commander";
import { api } from "./api.js";

type Email = { id: string; status: string; to: string[]; subject: string; created_at: string; error: string | null };
type Listed = { data: Email[]; daily_limit: number; sent_last_24h: number; remaining: number };

/** One line per email: when, status, recipients and subject. */
export function renderEmails(listed: Listed): string {
  const head = `${listed.remaining} of ${listed.daily_limit} emails left for the next 24 hours`;
  return [head, ...listed.data.map((email) => `${email.created_at}\t${email.status}\t${email.to.join(", ")}\t${email.subject}${email.error ? `\t${email.error}` : ""}`)].join("\n");
}

/** Registers sending and listing the workspace's transactional email. */
export function registerEmailCommands(emailCommand: Command): void {
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  emailCommand.command("send").description("send one plain-text email from your workspace; replies come to you. It sends at once")
    .requiredOption("--to <address...>", "up to 5 recipients")
    .requiredOption("--subject <text>", "a one-line subject")
    .option("--text <text>", "the body")
    .option("--text-file <path>", "read the body from a file (- for stdin)")
    .option("--attach <fileId...>", "attach workspace files by id (file_…): up to 5, 7 MiB together")
    .option("--json", "print as JSON")
    .action(async (opts: { to: string[]; subject: string; text?: string; textFile?: string; attach?: string[]; json?: boolean }) => {
      if ((opts.text === undefined) === (opts.textFile === undefined)) throw new Error("give --text or --text-file");
      const text = opts.text ?? readFileSync(opts.textFile === "-" ? 0 : opts.textFile!, "utf8");
      const { email: sent } = await api<{ email: Email }>("POST", "/emails", { to: opts.to, subject: opts.subject, text, ...(opts.attach?.length ? { attachments: opts.attach } : {}) });
      if (opts.json) print(sent); else console.log(`${sent.id} ${sent.status} to ${sent.to.join(", ")}`);
    });
  emailCommand.command("list").description("your workspace's recent emails and how many it can still send today")
    .option("--limit <n>", "how many (1-100)")
    .option("--json", "print as JSON")
    .action(async (opts: { limit?: string; json?: boolean }) => {
      const listed = await api<Listed>("GET", `/emails${opts.limit ? `?${new URLSearchParams({ limit: opts.limit })}` : ""}`);
      if (opts.json) print(listed); else console.log(renderEmails(listed));
    });
}
