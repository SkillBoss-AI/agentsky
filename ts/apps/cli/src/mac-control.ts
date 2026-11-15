import { randomUUID } from "node:crypto";
import type { Command } from "commander";
import { api } from "./api.js";

const controllers = (machine: string) => `/desktop/machines/${encodeURIComponent(machine)}/controllers`;
type Controller = { id: string; status: string; code?: string; label: string };

/** Registers pairing this CLI's key with one of your Macs, approved on that Mac, and the controls a paired key may use. */
export function registerMacControlCommands(mac: Command): void {
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  mac.command("pair <machine>").description("ask your Mac to let this key stop its local runs and answer their prompts; you allow it on the Mac")
    .option("--label <name>", "how the Mac names this key", "sky")
    .option("--no-wait", "return at once instead of waiting for the answer on the Mac")
    .action(async (machine: string, options: { label: string; wait: boolean }) => {
      let { controller } = await api<{ controller: Controller }>("POST", controllers(machine), { label: options.label });
      if (controller.status === "pending") console.error(`Allow it on your Mac. The code there should read ${controller.code}.`);
      while (options.wait && controller.status === "pending") {
        ({ controller } = await api<{ controller: Controller }>("GET", `${controllers(machine)}/${encodeURIComponent(controller.id)}?wait=25`));
      }
      print({ controller });
    });
  mac.command("controllers <machine>").description("list the devices and keys that may control your Mac")
    .action(async (machine: string) => print(await api("GET", controllers(machine))));
  mac.command("unpair <machine> <controller>").description("stop a device or key from controlling your Mac, at once")
    .action(async (machine: string, controller: string) => {
      await api("DELETE", `${controllers(machine)}/${encodeURIComponent(controller)}`);
      print({ removed: controller });
    });
  mac.command("stop <session>").description("stop a chat running on your Mac (this key must be paired with it)")
    .option("--request-id <id>", "stable retry identity; a retry stops once")
    .action(async (session: string, options: { requestId?: string }) => {
      print(await api("POST", `/desktop/sessions/${encodeURIComponent(session)}/stop`, { request_id: options.requestId ?? randomUUID(), surface: "api" }));
    });
  mac.command("start <text>").description("start a new chat on your newest online Mac with your own Claude Code or Codex (this key must be paired with it); the Mac picks the folder from the task")
    .option("--agent <agent>", "claude_code or codex", "claude_code")
    .option("--repository <owner/name>", "the GitHub repository the task is about, to find its folder")
    .option("--request-id <id>", "stable retry identity; a retry starts it once")
    .action(async (text: string, options: { agent: string; repository?: string; requestId?: string }) => {
      if (options.agent !== "claude_code" && options.agent !== "codex") throw new Error("agent must be claude_code or codex");
      print(await api("POST", "/desktop/chats", { text, request_id: options.requestId ?? randomUUID(), agent: options.agent, ...(options.repository ? { repository: options.repository } : {}), surface: "api" }));
    });
  mac.command("answer <session> <prompt> <decision>").description("allow or deny a command a chat on your Mac waits on; keychain commands are answered on the Mac only")
    .option("--request-id <id>", "stable retry identity; a retry answers once")
    .action(async (session: string, prompt: string, decision: string, options: { requestId?: string }) => {
      if (decision !== "allow" && decision !== "deny") throw new Error("decision must be allow or deny");
      print(await api("POST", `/desktop/sessions/${encodeURIComponent(session)}/prompts/${encodeURIComponent(prompt)}/answer`, { request_id: options.requestId ?? randomUUID(), decision, surface: "api" }));
    });
}
