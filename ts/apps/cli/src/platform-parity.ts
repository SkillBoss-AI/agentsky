import type { Command } from "commander";
import { api } from "./api.js";
import { deprecatedCommand, listPluginResources } from "./plugins.js";

/** Registers account deletion, WhatsApp QR pairing and gateway capability controls. */
export function registerPlatformParityCommands(program: Command, channel: Command): void {
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  program.command("delete-account").description("request deletion of your own account; queued for support, irreversible when completed")
    .requiredOption("--confirm <DELETE>", "explicitly confirm account deletion")
    .action(async (options: { confirm: string }) => {
      if (options.confirm !== "DELETE") throw new Error("Pass --confirm DELETE to request account deletion.");
      print(await api("POST", "/account/deletion", { confirm: options.confirm }));
    });
  const whatsapp = channel.command("whatsapp").description("pair your own WhatsApp account; scan the returned QR with WhatsApp on your phone");
  whatsapp.command("pair <session>").description("start QR pairing on a session you own")
    .action(async (session: string) => print(await api("POST", "/channels/whatsapp/pairing", { session })));
  whatsapp.command("status").description("read current pairing state and QR")
    .action(async () => print(await api("GET", "/channels/whatsapp/pairing")));
  program.command("gateway-capabilities").description("deprecated: sky plugins list --view discover --source tool")
    .action(async () => {
      deprecatedCommand("gateway-capabilities", "list --view discover --source tool");
      print(await listPluginResources({ view: "discover", source: "tool" }));
    });
}
