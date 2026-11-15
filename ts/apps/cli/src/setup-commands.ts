import type { Command } from "commander";
import { api, ApiError } from "./api.js";
import { cancelWithKey } from "./setup.js";

type MoveIn = { kind: "invite" } | { kind: "moving"; grantId: string; harnessLabel: string } | { kind: "done"; grantId: string; landed: number; instructions: string | null; instructionError?: string; instructionRetryError?: string };

export function readMoveIn(): Promise<{ moveIn: MoveIn | null }> {
  return api<{ moveIn: MoveIn | null }>("GET", "/imports/move-in");
}

export function renderMoveIn(moveIn: MoveIn | null): string {
  if (!moveIn) return "nothing to report";
  if (moveIn.kind === "invite") return "nothing has been moved from a computer yet; run `sky setup`";
  if (moveIn.kind === "moving") return `moving from ${moveIn.harnessLabel} (${moveIn.grantId})`;
  const problem = moveIn.instructionError ?? moveIn.instructionRetryError;
  return [`moved: ${moveIn.landed} skill${moveIn.landed === 1 ? "" : "s"} landed`, moveIn.instructions ? `instructions ${moveIn.instructions}` : null, problem ?? null].filter(Boolean).join("; ");
}

/** The move to stop: the one named, or the one running now. */
export async function cancelMove(grant?: string): Promise<{ status: string; replayed: boolean }> {
  let id = grant;
  if (!id) {
    const { moveIn } = await readMoveIn();
    if (moveIn?.kind !== "moving") throw new ApiError(404, "not_found", "no move is running; name one with its grant id, or a key with --key");
    id = moveIn.grantId;
  }
  return api("POST", `/imports/move-in/${encodeURIComponent(id)}/cancel`, {});
}

/** Registers what `sky setup` reads and stops, beside the run itself. `sky setup` declares `--key` and `--json` too, and it takes them first, so each action reads them with the parent's. */
export function registerSetupCommands(setupCommand: Command): void {
  setupCommand.command("status").description("where moving this computer's setup in stands, as the composer's card shows it")
    .option("--json", "print as JSON")
    .action(async (_opts: unknown, command: Command) => {
      const opts = command.optsWithGlobals<{ json?: boolean }>();
      const { moveIn } = await readMoveIn();
      console.log(opts.json ? JSON.stringify({ moveIn }, null, 2) : renderMoveIn(moveIn));
    });
  setupCommand.command("cancel [grant]").description("stop a move: the one running now, the one named, or the one a setup key from a pasted prompt belongs to. Nothing already sent is undone")
    .option("--key <key>", "the setup key from the pasted prompt, for a move nothing has claimed yet")
    .option("--json", "print as JSON")
    .action(async (grant: string | undefined, _opts: unknown, command: Command) => {
      const opts = command.optsWithGlobals<{ key?: string; json?: boolean }>();
      const result = opts.key ? await cancelWithKey(opts.key) : await cancelMove(grant);
      console.log(opts.json ? JSON.stringify(result, null, 2) : result.replayed ? "already cancelled" : "cancelled");
    });
  setupCommand.command("skip").description("skip setup, as the setup page's Skip does: a key named by --grant stops working")
    .option("--grant <id>", "the setup key's grant id")
    .option("--json", "print as JSON")
    .action(async (_opts: unknown, command: Command) => {
      const opts = command.optsWithGlobals<{ grant?: string; json?: boolean }>();
      const result = await api<{ skipped: boolean }>("POST", "/imports/setup/skip", opts.grant ? { grant_id: opts.grant } : {});
      console.log(opts.json ? JSON.stringify(result, null, 2) : result.skipped ? "skipped" : "that key had already finished or run out");
    });
}
