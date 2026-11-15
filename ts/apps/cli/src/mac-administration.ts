import type { Command } from "commander";
import { administrationOperations, parseAdministrationCall } from "@agent/spec/device-administration";
import { api } from "./api.js";

/** Registers the exact native owner-administration caller, sharing the server validation contract. */
export function registerMacAdministrationCommands(mac: Command): void {
  mac.command("administration <machine> <operation>")
    .description("invoke an exact native owner operation; requires your unrestricted account-wide admin key")
    .option("--arguments <json>", "operation arguments matching its published schema", "{}")
    .requiredOption("--request-id <id>", "stable operation identity; reuse on retry")
    .option("--workspace <slug>", "checked operation context; does not grant account-owner authority")
    .option("--personal-workspace", "explicitly select your default workspace")
    .addHelpText("after", `\nExact operations:\n${administrationOperations.join("\n")}\n\nUse device_prepare_local_agents with {} to prepare the default local CLIs. It returns progress immediately. Read device_setup_state with a fresh request id to refresh progress. Reuse a preparation request id only when retrying that request.\n\nComplete Result PNG: device_capture_arena_chart --arguments '{"target":{"kind":"thread-result","threadId":"THREAD_ID"},"filePath":"/authorized/result.png"}' --workspace WORKSPACE --request-id NEW_REQUEST_ID\nThe checked workspace authorizes the thread. target and rect are exclusive. Opens a normal Mac window; failed reads, hidden blind Results, navigation or revocation refuse export. Running and authorized unknown facts remain snapshots. Use filePath for large images; after result_changed use a new request id.\n\nSign-out, relaunch and restart-to-update return pending admission, not completed action.\n`)
    .action(async (machine: string, operation: string, options: { arguments: string; requestId: string; workspace?: string; personalWorkspace?: boolean }) => {
      if (options.workspace !== undefined && options.personalWorkspace) throw new Error("Use either --workspace or --personal-workspace");
      if (options.workspace !== undefined && !/^[A-Za-z0-9_-]{1,200}$/.test(options.workspace)) throw new Error("Invalid operation workspace slug");
      const input = parseAdministrationCall(operation, { arguments: JSON.parse(options.arguments), request_id: options.requestId });
      const query = options.personalWorkspace ? "?workspace=" : options.workspace !== undefined ? `?workspace=${encodeURIComponent(options.workspace)}` : "";
      const result = await api("POST", `/desktop/machines/${encodeURIComponent(machine)}/administration/${encodeURIComponent(operation)}${query}`, input);
      console.log(JSON.stringify(result, null, 2));
    });
}
