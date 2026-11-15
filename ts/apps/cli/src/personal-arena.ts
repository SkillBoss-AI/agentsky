import type { Command } from "commander";
import { api } from "./api.js";

const root = "/arena/personal";
const match = (id: string) => `${root}/${encodeURIComponent(id)}`;

export function readPersonalArenaBoards(): Promise<unknown> { return api("GET", `${root}/boards`); }
export function readPersonalArena(): Promise<unknown> { return api("GET", root); }
export function readPersonalArenaMatch(id: string): Promise<unknown> { return api("GET", match(id)); }
export function startPersonalArenaPreset(input: { task: string; preset: string; requestId: string; billing: "normal"; timezone?: string }): Promise<unknown> { return api("POST", root, input); }
export function votePersonalArena(id: string, input: { winnerColumnId?: string; outcome?: "win" | "tie" | "both_bad"; why?: string[]; failures?: Record<string, string[]>; ranking?: string[]; comment?: string; commentConsent?: boolean }): Promise<unknown> { return api("POST", `${match(id)}/vote`, input); }
export function readPersonalArenaComments(id: string): Promise<unknown> { return api("GET", `${match(id)}/comment`); }
export function publishPersonalArenaComment(id: string, body: string, consent: boolean): Promise<unknown> { return api("POST", `${match(id)}/comment`, { body, consent }); }
export function removePersonalArenaComment(id: string): Promise<unknown> { return api("DELETE", `${match(id)}/comment`); }

/** Registers the person's Arena controls, separate from anonymous community statistics. */
export function registerPersonalArenaCommands(program: Command): void {
  const arena = program.command("personal-arena").description("your Arena match, verdict and comments; preset comparisons use normal usage pricing");
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  arena.command("boards").description("read runnable paid presets, public quotes and harness boards").action(async () => print(await readPersonalArenaBoards()));
  arena.command("state").description("read standings and your unfinished match in the selected workspace").action(async () => print(await readPersonalArena()));
  arena.command("read <id>").description("read your match; blind contestants stay masked until your verdict").action(async (id: string) => print(await readPersonalArenaMatch(id)));
  arena.command("start <preset>").description("start a paid preset comparison; free Arena matches are retired")
    .requiredOption("--task <text>", "task for all contestants")
    .requiredOption("--request-id <id>", "stable retry identity, 16–100 letters, digits, dashes or underscores")
    .requiredOption("--billing <normal>", "normal usage pricing; must be normal")
    .option("--timezone <zone>", "IANA timezone")
    .action(async (preset: string, options: { task: string; requestId: string; billing: string; timezone?: string }) => {
      if (options.billing !== "normal") throw new Error("Pass --billing normal to use normal usage pricing.");
      print(await startPersonalArenaPreset({ ...options, preset, billing: "normal" }));
    });
  arena.command("vote <id>").description("record your owned match verdict and reveal contestants; cannot vote twice")
    .option("--winner <column>", "winning column id")
    .option("--outcome <outcome>", "win, tie or both_bad")
    .option("--why <reasons...>", "vote reasons")
    .option("--ranking <columns...>", "whole contestant order, best first")
    .option("--failures <json>", "failure tags by contestant column id")
    .option("--comment <text>", "public comment under your credited name")
    .option("--publish-comment", "consent to publishing the comment publicly")
    .action(async (id: string, options: { winner?: string; outcome?: string; why?: string[]; ranking?: string[]; failures?: string; comment?: string; publishComment?: boolean }) => {
      if (options.outcome !== undefined && !["win", "tie", "both_bad"].includes(options.outcome)) throw new Error("outcome must be win, tie or both_bad");
      if (options.comment?.trim() && !options.publishComment) throw new Error("Pass --publish-comment to publish your comment publicly.");
      const failures: unknown = options.failures === undefined ? undefined : JSON.parse(options.failures);
      if (failures !== undefined && (!failures || typeof failures !== "object" || Array.isArray(failures) || !Object.values(failures).every((tags) => Array.isArray(tags) && tags.every((tag) => typeof tag === "string")))) throw new Error("failures must be a JSON object of string arrays");
      print(await votePersonalArena(id, { winnerColumnId: options.winner, outcome: options.outcome as "win" | "tie" | "both_bad" | undefined, why: options.why, ranking: options.ranking, failures: failures as Record<string, string[]> | undefined, comment: options.comment, commentConsent: options.publishComment }));
    });
  arena.command("comments <id>").description("read your comment and public comments on the decided lineup").action(async (id: string) => print(await readPersonalArenaComments(id)));
  arena.command("comment <id> <body>").description("publish one public comment on your decided match")
    .requiredOption("--consent", "consent to public display under your credited name")
    .action(async (id: string, body: string, options: { consent: boolean }) => print(await publishPersonalArenaComment(id, body, options.consent)));
  arena.command("remove-comment <id>").description("remove your own comment; staff-hidden comments remain hidden").action(async (id: string) => print(await removePersonalArenaComment(id)));
}
