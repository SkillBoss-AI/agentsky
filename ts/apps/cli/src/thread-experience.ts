import { randomUUID } from "node:crypto";
import type { Command } from "commander";
import { api } from "./api.js";

export async function startExperienceThread(experience: string, text: string, options: { requestId?: string; timezone?: string } = {}): Promise<{ playgroundId: string; sessionId: string | null }> {
  const requestId = options.requestId ?? randomUUID();
  if (!/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) throw new Error("request-id must contain 16–100 letters, digits, underscores or hyphens.");
  if (!text.trim() || text.trim().length > 20_000) throw new Error("text must contain 1–20000 characters.");
  return api("POST", "/threads/experiences", { experience, text, requestId, ...(options.timezone === undefined ? {} : { timezone: options.timezone }) });
}

export function registerExperienceThreadCommand(thread: Command): void {
  thread.command("experience <experience> <text>").description("start a catalog experience through the same Mac/web thread owner")
    .option("--request-id <id>", "reuse the same 16–100 character id when retrying; defaults to a new UUID")
    .option("--timezone <iana>", "the person's IANA timezone")
    .action(async (experience: string, text: string, options: { requestId?: string; timezone?: string }) => {
      const requestId = options.requestId ?? randomUUID();
      console.error(`Request id: ${requestId}`);
      console.log(JSON.stringify(await startExperienceThread(experience, text, { ...options, requestId }), null, 2));
    });
}
