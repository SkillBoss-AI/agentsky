import type { Command } from "commander";
import { browserDownloadArguments, browserDownloadNames } from "@agent/spec/browser-downloads";
import { callDeviceTool } from "./mac.js";

/** Registers named callers for the existing browser reach download owner. */
export function registerMacBrowserDownloadCommands(mac: Command): void {
  for (const operation of browserDownloadNames) {
    mac.command(`browser-${operation.replaceAll("_", "-")} <mount>`)
      .description(`${operation} on this browser reach; download uses a current read_page AX ref and an authorized file_path, never a URL; cancel returns saving while an admitted native commit awaits its receipt, so poll browser-download-status; all four calls require a personal write key`)
      .option("--arguments <json>", "exact browser download arguments", "{}")
      .requiredOption("--request-id <id>", "stable request identity; reuse only on retry")
      .option("--workspace <slug>", "operation workspace")
      .option("--personal-workspace", "explicitly select your default workspace")
      .action(async (mount: string, options: { arguments: string; requestId: string; workspace?: string; personalWorkspace?: boolean }) => {
        if (options.workspace !== undefined && options.personalWorkspace) throw new Error("Use either --workspace or --personal-workspace");
        const args = browserDownloadArguments[operation].parse(JSON.parse(options.arguments));
        const result = await callDeviceTool(mount, operation, args, options.requestId, options.personalWorkspace ? null : options.workspace);
        console.log(JSON.stringify(result, null, 2));
        if (result.isError) process.exitCode = 1;
      });
  }
}
